import { ROOM_CLEANING_MINUTES } from "@/lib/room-cleaning-shared";
import "server-only";

import { addMinutes } from "date-fns";
import {
  KARAOKE_MAX_BOOKING_HOURS,
  resourceByCode,
} from "@/lib/constants";
import { bookWithCheckout } from "@/lib/booking/checkout";
import {
  getImportedSchedule,
  mergeImportedReservations,
} from "@/lib/entertainment-schedule/client";
import { normalizePhone, phonesMatch } from "@/lib/phone";
import { partyRoomExtensionPrice } from "@/lib/booking/party-room-extension-price";
import { getVenuePricingSnapshot } from "@/lib/pricing-config-store";
import {
  intervalFitsVenueHours,
  overlapsExisting,
} from "@/lib/reservations/availability";
import {
  demoListAllReservations,
  demoListReservationsInRange,
  demoListSinga,
} from "@/lib/reservations/demo-store";
import { encodePendingKioskExtension } from "@/lib/reservations/kiosk-extension-metadata";
import {
  rowToReservation,
  rowToSinga,
  type ReservationRow,
  type SingaRow,
} from "@/lib/reservations/map";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { fetchReservationsForVenueRange } from "@/lib/supabase/reservation-queries";
import type { Reservation, SingaSession } from "@/lib/types/reservation";
import { isSessionLive } from "@/lib/singa/session-utils";
import {
  formatVenueTime,
  operatingDayInVenue,
  operatingDayNowInVenue,
} from "@/lib/venue-time";

const SOURCE_LOOKBACK_HOURS = 3;
const SOURCE_LOOKAHEAD_MINUTES = 30;

export type KioskExtensionRoom = {
  resourceCode: string;
  resourceName: string;
  startsAt: string;
  endsAt: string;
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
  sourceReservationId: string;
  sourceSessionId: string;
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
        reservation.status === "checked_in" &&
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

async function findActiveSourceSession(
  source: Reservation,
  now: Date,
): Promise<SingaSession> {
  const sessions = !isSupabaseConfigured()
    ? demoListSinga(source.id)
    : await (async () => {
        const { data, error } = await createAdminClient()
          .from("singa_sessions")
          .select("*")
          .eq("reservation_id", source.id)
          .order("created_at", { ascending: false });
        if (error) throw new Error(error.message);
        return (data ?? []).map((row) => rowToSinga(row as SingaRow));
      })();
  const active = sessions.find((session) => isSessionLive(session, now));
  if (!active) {
    throw new Error(
      "Start your current karaoke room before adding more time",
    );
  }
  return active;
}

async function listExistingForDay(day: string): Promise<Reservation[]> {
  const nextDate = new Date(`${day}T12:00:00Z`);
  nextDate.setUTCDate(nextDate.getUTCDate() + 1);
  const nextDay = nextDate.toISOString().slice(0, 10);
  const local = isSupabaseConfigured()
    ? await fetchReservationsForVenueRange(day, nextDay)
    : demoListReservationsInRange(day, nextDay);
  const imported = (await getImportedSchedule(day, day, { requireFresh: true })).reservations;
  return mergeImportedReservations(local, imported).filter(
    (reservation) => operatingDayInVenue(reservation.startsAt) === day,
  );
}

export function assertKioskExtensionDuration(durationMinutes: number): void {
  if (
    !Number.isInteger(durationMinutes) ||
    durationMinutes < 60 ||
    durationMinutes > KARAOKE_MAX_BOOKING_HOURS * 60 ||
    durationMinutes % 60 !== 0
  ) {
    throw new Error("Extra time must be selected in full-hour increments");
  }
}

export function kioskExtensionInterval(
  sourceEndsAt: string,
  sessionExpiresAt: string,
  durationMinutes: number,
): { startsAt: string; endsAt: string } {
  assertKioskExtensionDuration(durationMinutes);
  const sourceEnd = new Date(sourceEndsAt);
  const sessionEnd = new Date(sessionExpiresAt);
  if (
    Number.isNaN(sourceEnd.getTime()) ||
    Number.isNaN(sessionEnd.getTime())
  ) {
    throw new Error("The current karaoke room timer is invalid");
  }
  const starts = sourceEnd > sessionEnd ? sourceEnd : sessionEnd;
  return {
    startsAt: starts.toISOString(),
    endsAt: addMinutes(starts, durationMinutes).toISOString(),
  };
}

export async function getKioskExtensionOptions(
  phone: string,
  durationMinutes: number,
  now = new Date(),
): Promise<KioskExtensionOptions> {
  assertKioskExtensionDuration(durationMinutes);
  const source = await findExtensionSource(phone, now);
  const sourceSession = await findActiveSourceSession(source, now);
  const interval = kioskExtensionInterval(
    source.endsAt,
    sourceSession.expiresAt,
    durationMinutes,
  );
  const starts = new Date(interval.startsAt);
  if (starts <= now) {
    throw new Error(
      "This room's booked time has ended. Create a new reservation instead.",
    );
  }
  const startsAt = interval.startsAt;
  const endsAt = interval.endsAt;
  const day = operatingDayInVenue(startsAt);
  const existing = await listExistingForDay(day);
  const pricing = (await getVenuePricingSnapshot()).config;
  const extensionPriceCents = partyRoomExtensionPrice(source, durationMinutes, pricing);

  const resource = resourceByCode(source.resourceCode);
  const rooms =
    !resource || resource.bookingType !== "karaoke"
      ? []
      : [resource].flatMap<KioskExtensionRoom>((room) => {
          const excludeReservationId =
            room.code === source.resourceCode ? source.id : undefined;
          const available =
            intervalFitsVenueHours(day, startsAt, endsAt) &&
            !overlapsExisting(
              existing,
              room.code,
              startsAt,
              endsAt,
              excludeReservationId,
            );
          if (!available) return [];
          return [
            {
              resourceCode: room.code,
              resourceName: room.name,
              startsAt,
              endsAt,
              startsAtLabel: formatVenueTime(starts),
              durationMinutes,
              priceCents: extensionPriceCents,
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
    sourceReservationId: source.id,
    sourceSessionId: sourceSession.id,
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
      `That room no longer has enough time before its next booking and ${ROOM_CLEANING_MINUTES}-minute reset`,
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
    sendPaymentLinkSms: true,
    excludeReservationId:
      selected.resourceCode === source.resourceCode ? source.id : undefined,
    notes: encodePendingKioskExtension({
      sourceReservationId: options.sourceReservationId,
      sourceSessionId: options.sourceSessionId,
      durationMinutes: selected.durationMinutes,
      targetSingaExpiresAt: selected.endsAt,
    }),
    allowUnalignedStart: true,
    extensionSource: source,
  });
}
