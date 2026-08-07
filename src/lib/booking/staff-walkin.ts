import { addMinutes } from "date-fns";
import { resourceByCode } from "@/lib/constants";
import {
  demoCreateReservation,
  demoListReservations,
  demoUpdateReservation,
} from "@/lib/reservations/demo-store";
import { overlapsExisting } from "@/lib/reservations/availability";
import { generateConfirmationCode } from "@/lib/reservations/codes";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { venueDayQueryBounds } from "@/lib/supabase/reservation-queries";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkInWithSinga, startStaffSingaSession } from "@/lib/singa/session";
import { isSingaConfigured } from "@/lib/singa/config";
import type { Reservation, SingaSession } from "@/lib/types/reservation";
import { reservationDayInVenue } from "@/lib/venue-time";

export type StaffWalkInInput = {
  resourceCode: string;
  guestName: string;
  guestEmail?: string;
  guestPhone?: string;
  partySize: number;
  startsAt?: string;
  durationMinutes: number;
  markPaid?: boolean;
  payAtVenue?: boolean;
  vipBookingKind?: Reservation["vipBookingKind"];
  vipAddon?: Reservation["vipAddon"];
  singaMode?: "none" | "guest_code" | "staff_timer";
};

export type StaffWalkInResult = {
  reservation: Reservation;
  singaCode: string | null;
  singaSession: SingaSession | null;
  singaError: string | null;
  demo: boolean;
};

async function persistWalkInReservation(
  input: StaffWalkInInput,
): Promise<{ reservation: Reservation; demo: boolean }> {
  const resource = resourceByCode(input.resourceCode);
  if (!resource) throw new Error("Unknown room");

  const startsAt = input.startsAt ?? new Date().toISOString();
  const endsAt = addMinutes(new Date(startsAt), input.durationMinutes).toISOString();
  const priceCents = Math.round(
    (resource.hourlyRateCents * input.durationMinutes) / 60,
  );
  const venueDay = reservationDayInVenue(startsAt);
  const paymentStatus = "paid";
  const status = "confirmed";

  if (!isSupabaseConfigured()) {
    const existing = demoListReservations(venueDay);
    if (overlapsExisting(existing, input.resourceCode, startsAt, endsAt)) {
      throw new Error(
        "That room is already booked for this time, including the 20-minute room reset",
      );
    }

    const created = demoCreateReservation({
      resourceCode: input.resourceCode,
      guestName: input.guestName,
      guestEmail: input.guestEmail,
      guestPhone: input.guestPhone,
      partySize: input.partySize,
      startsAt,
      durationMinutes: input.durationMinutes,
      markPaid: paymentStatus === "paid",
      status,
      paymentStatus,
      notes: "Walk-in (staff)",
      vipAddon: input.vipAddon ?? null,
      vipBookingKind: input.vipBookingKind ?? null,
    });

    return { reservation: created, demo: true };
  }

  const supabase = createAdminClient();
  const { start, end } = venueDayQueryBounds(venueDay);
  const { data: existingRows } = await supabase
    .from("reservations")
    .select("*")
    .eq("resource_code", input.resourceCode)
    .gte("starts_at", start)
    .lte("starts_at", end);

  const existing = (existingRows ?? []).map((row) =>
    rowToReservation(row as ReservationRow),
  );
  if (overlapsExisting(existing, input.resourceCode, startsAt, endsAt)) {
    throw new Error(
      "That room is already booked for this time, including the 20-minute room reset",
    );
  }

  const confirmationCode = generateConfirmationCode(input.resourceCode);
  const { data, error } = await supabase
    .from("reservations")
    .insert({
      confirmation_code: confirmationCode,
      reservation_token: confirmationCode,
      resource_code: input.resourceCode,
      booking_type: resource.bookingType,
      guest_name: input.guestName,
      guest_email: input.guestEmail ?? null,
      guest_phone: input.guestPhone ?? null,
      party_size: input.partySize,
      starts_at: startsAt,
      ends_at: endsAt,
      duration_minutes: input.durationMinutes,
      price_cents: priceCents,
      payment_status: paymentStatus,
      status,
      notes: "Walk-in (staff)",
      vip_addon: input.vipAddon ?? null,
      vip_booking_kind: input.vipBookingKind ?? null,
    })
    .select("*")
    .single();

  if (error) throw new Error(error.message);
  return {
    reservation: rowToReservation(data as ReservationRow),
    demo: false,
  };
}

export async function createStaffWalkIn(
  input: StaffWalkInInput,
): Promise<StaffWalkInResult> {
  const resource = resourceByCode(input.resourceCode);
  if (!resource) throw new Error("Unknown room");

  const partySize = Number(input.partySize) || 1;
  const durationMinutes = Number(input.durationMinutes);

  if (!input.guestName?.trim()) {
    throw new Error("Guest name is required");
  }
  if (!durationMinutes) {
    throw new Error("Duration is required");
  }
  if (input.payAtVenue || input.markPaid === false) {
    throw new Error("Staff bookings must be paid before they are added to the calendar");
  }
  if (partySize > resource.capacityMax || partySize < resource.capacityMin) {
    throw new Error(
      `Party size must be ${resource.capacityMin}–${resource.capacityMax}`,
    );
  }

  const hours = durationMinutes / 60;
  if (hours < resource.minHours || hours > resource.maxHours) {
    throw new Error(
      `Duration must be between ${resource.minHours} and ${resource.maxHours} hours`,
    );
  }

  if (resource.bookingType === "vip") {
    if (!input.vipBookingKind || !["event", "walk_in"].includes(input.vipBookingKind)) {
      throw new Error("VIP staff bookings require Event or Walk-in");
    }
    if (input.vipBookingKind === "walk_in" && !input.vipAddon) {
      throw new Error("Walk-in VIP bookings require an add-on choice");
    }
    if (input.vipBookingKind === "event" && input.vipAddon) {
      throw new Error("Event VIP bookings do not include add-on selection");
    }
  }

  const { reservation, demo } = await persistWalkInReservation({
    ...input,
    guestName: input.guestName.trim(),
    partySize,
    durationMinutes,
  });

  if (resource.bookingType === "vip") {
    return {
      reservation,
      singaCode: null,
      singaSession: null,
      singaError: null,
      demo,
    };
  }

  if (input.singaMode === undefined || input.singaMode === "none") {
    return {
      reservation,
      singaCode: null,
      singaSession: null,
      singaError: null,
      demo,
    };
  }

  if (input.singaMode === "staff_timer") {
    try {
      const { session } = await startStaffSingaSession(
        reservation,
        demo,
        durationMinutes,
      );

      return {
        reservation,
        singaCode: null,
        singaSession: session,
        singaError: null,
        demo,
      };
    } catch (e) {
      return {
        reservation,
        singaCode: null,
        singaSession: null,
        singaError:
          e instanceof Error ? e.message : "Could not start room timer",
        demo,
      };
    }
  }

  if (!isSingaConfigured()) {
    return {
      reservation,
      singaCode: null,
      singaSession: null,
      singaError: "Singa not configured — booking saved without room code",
      demo,
    };
  }

  try {
    const { session } = await checkInWithSinga(
      reservation,
      demo,
      durationMinutes,
    );
    const updated =
      demoUpdateReservation(reservation.id, { status: "checked_in" }) ??
      reservation;

    return {
      reservation: updated,
      singaCode: session.sessionCode,
      singaSession: session,
      singaError: null,
      demo,
    };
  } catch (e) {
    return {
      reservation,
      singaCode: null,
      singaSession: null,
      singaError:
        e instanceof Error ? e.message : "Could not generate Singa code",
      demo,
    };
  }
}
