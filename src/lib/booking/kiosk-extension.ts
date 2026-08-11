import "server-only";

import { RESOURCES } from "@/lib/constants";
import { bookWithCheckout } from "@/lib/booking/checkout";
import {
  getImportedSchedule,
  mergeImportedReservations,
} from "@/lib/entertainment-schedule/client";
import { normalizePhone, phonesMatch } from "@/lib/phone";
import { displayBookingTotalCents, isWeekendRateDate } from "@/lib/pricing";
import { availableSlotsForResource } from "@/lib/reservations/availability";
import {
  demoListAllReservations,
  demoListReservationsInRange,
} from "@/lib/reservations/demo-store";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { fetchReservationsForVenueRange } from "@/lib/supabase/reservation-queries";
import type { Reservation } from "@/lib/types/reservation";
import {
  formatVenueTime,
  operatingDayInVenue,
  operatingDayNowInVenue,
} from "@/lib/venue-time";

const EXTENSION_STEP_MINUTES = 10;
const SOURCE_LOOKBACK_HOURS = 3;
const SOURCE_LOOKAHEAD_MINUTES = 30;

export type KioskExtensionRoom = {
  resourceCode: string;
  resourceName: string;
  startsAt: string;
  startsAtLabel: string;
  durationMinutes: number;
  priceCents: number;
};

export type KioskExtensionOptions = {
  phone: string;
  guestName: string;
  durationMinutes: number;
  startsAt: string;
  startsAtLabel: string;
  rooms: KioskExtensionRoom[];
};

async function listExtensionSourceReservations(): Promise<Reservation[]> {
  if (!isSupabaseConfigured()) return demoListAllReservations();

  const { data, error } = await createAdminClient()
    .from("reservations")
    .select("*")
    .eq("booking_type", "karaoke")
    .eq("payment_status", "paid")
    .in("status", ["confirmed", "checked_in"])
    .order("ends_at", { ascending: false })
    .limit(200);

  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => rowToReservation(row as ReservationRow));
}

async function findExtensionSource(
  phone: string,
  now: Date,
): Promise<Reservation> {
  const normalizedPhone = normalizePhone(phone);
  const earliestEnd = now.getTime() - SOURCE_LOOKBACK_HOURS * 60 * 60_000;
  const latestStart = now.getTime() + SOURCE_LOOKAHEAD_MINUTES * 60_000;
  const today = operatingDayNowInVenue();
  const matches = (await listExtensionSourceReservations())
    .filter(
      (reservation) =>
        reservation.bookingType === "karaoke" &&
        reservation.paymentStatus === "paid" &&
        ["confirmed", "checked_in"].includes(reservation.status) &&
        reservation.guestPhone &&
        phonesMatch(reservation.guestPhone, normalizedPhone) &&
        operatingDayInVenue(reservation.startsAt) === today &&
        new Date(reservation.endsAt).getTime() >= earliestEnd &&
        new Date(reservation.startsAt).getTime() <= latestStart,
    )
    .sort(
      (a, b) =>
        new Date(b.endsAt).getTime() - new Date(a.endsAt).getTime(),
    );

  if (!matches[0]) {
    throw new Error(
      "No recent paid karaoke reservation was found for that phone number",
    );
  }
  return matches[0];
}

function extensionStart(source: Reservation, now: Date): Date {
  const sourceEnd = new Date(source.endsAt).getTime();
  const baseline = Math.max(sourceEnd, now.getTime());
  const stepMs = EXTENSION_STEP_MINUTES * 60_000;
  let rounded = Math.ceil(baseline / stepMs) * stepMs;
  if (rounded <= now.getTime()) rounded += stepMs;
  return new Date(rounded);
}

async function listExistingForDay(day: string): Promise<Reservation[]> {
  const nextDate = new Date(`${day}T12:00:00Z`);
  nextDate.setUTCDate(nextDate.getUTCDate() + 1);
  const nextDay = nextDate.toISOString().slice(0, 10);
  const local = isSupabaseConfigured()
    ? await fetchReservationsForVenueRange(day, nextDay)
    : demoListReservationsInRange(day, nextDay);
  const imported = (await getImportedSchedule(day, day)).reservations;
  return mergeImportedReservations(local, imported).filter(
    (reservation) => operatingDayInVenue(reservation.startsAt) === day,
  );
}

function assertExtensionDuration(durationMinutes: number): void {
  if (
    !Number.isInteger(durationMinutes) ||
    durationMinutes < 60 ||
    durationMinutes > 360 ||
    durationMinutes % 60 !== 0
  ) {
    throw new Error("Extra time must be selected in full-hour increments");
  }
}

export async function getKioskExtensionOptions(
  phone: string,
  durationMinutes: number,
  now = new Date(),
): Promise<KioskExtensionOptions> {
  assertExtensionDuration(durationMinutes);
  const source = await findExtensionSource(phone, now);
  const starts = extensionStart(source, now);
  const startsAt = starts.toISOString();
  const day = operatingDayInVenue(startsAt);
  const existing = await listExistingForDay(day);
  const closeHour = isWeekendRateDate(day) ? 25 : 23;

  const rooms = RESOURCES.filter(
    (resource) =>
      resource.bookingType === "karaoke" &&
      source.partySize >= resource.capacityMin &&
      source.partySize <= resource.capacityMax,
  ).flatMap<KioskExtensionRoom>((resource) => {
    const available = availableSlotsForResource(
      day,
      resource.code,
      durationMinutes,
      existing,
      {
        closeHour,
        excludeReservationId:
          resource.code === source.resourceCode ? source.id : undefined,
      },
    ).some((slot) => slot.startsAt === startsAt);
    if (!available) return [];
    return [
      {
        resourceCode: resource.code,
        resourceName: resource.name,
        startsAt,
        startsAtLabel: formatVenueTime(starts),
        durationMinutes,
        priceCents: displayBookingTotalCents(
          resource,
          day,
          durationMinutes / 60,
        ),
      },
    ];
  });

  return {
    phone: normalizePhone(phone),
    guestName: source.guestName,
    durationMinutes,
    startsAt,
    startsAtLabel: formatVenueTime(starts),
    rooms,
  };
}

export async function createKioskExtensionCheckout(input: {
  phone: string;
  resourceCode: string;
  durationMinutes: number;
  checkoutOrigin?: string;
}) {
  const now = new Date();
  const source = await findExtensionSource(input.phone, now);
  const options = await getKioskExtensionOptions(
    input.phone,
    input.durationMinutes,
    now,
  );
  const selected = options.rooms.find(
    (room) => room.resourceCode === input.resourceCode,
  );
  if (!selected) {
    throw new Error(
      "That room no longer has enough time before its next booking and 20-minute reset",
    );
  }

  return bookWithCheckout({
    resourceCode: selected.resourceCode,
    guestName: source.guestName,
    guestEmail: source.guestEmail ?? "",
    guestPhone: options.phone,
    partySize: source.partySize,
    startsAt: selected.startsAt,
    durationMinutes: selected.durationMinutes,
    checkoutOrigin: input.checkoutOrigin,
    excludeReservationId:
      selected.resourceCode === source.resourceCode ? source.id : undefined,
  });
}
