import { addMinutes } from "date-fns";
import {
  availableSlotsForResource,
  overlapsExisting,
  type AvailableSlot,
} from "@/lib/reservations/availability";
import {
  demoGetReservation,
  demoListReservations,
  demoUpdateReservation,
} from "@/lib/reservations/demo-store";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  filterRowsByVenueDay,
  venueDayQueryBounds,
} from "@/lib/supabase/reservation-queries";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import type { Reservation } from "@/lib/types/reservation";
import { reservationDayInVenue } from "@/lib/venue-time";
import { reservationModifyToken } from "./customer-links";

const MODIFIABLE_STATUSES = new Set(["pending_payment", "confirmed"]);

export type CustomerModifyReservation = Pick<
  Reservation,
  | "id"
  | "confirmationCode"
  | "resourceCode"
  | "resourceName"
  | "bookingType"
  | "guestName"
  | "guestEmail"
  | "partySize"
  | "startsAt"
  | "endsAt"
  | "durationMinutes"
  | "priceCents"
  | "paymentStatus"
  | "status"
  | "vipAddon"
  | "vipBookingKind"
>;

export type CustomerModifyPayload = {
  reservation: CustomerModifyReservation;
  date: string;
  slots: AvailableSlot[];
  modifiable: boolean;
  reason: string | null;
};

function assertToken(reservation: Reservation, token: string): void {
  const expected = reservationModifyToken(reservation);
  if (!token || token !== expected) {
    throw new Error("This reservation link is invalid or expired");
  }
}

function toCustomerReservation(
  reservation: Reservation,
): CustomerModifyReservation {
  return {
    id: reservation.id,
    confirmationCode: reservation.confirmationCode,
    resourceCode: reservation.resourceCode,
    resourceName: reservation.resourceName,
    bookingType: reservation.bookingType,
    guestName: reservation.guestName,
    guestEmail: reservation.guestEmail,
    partySize: reservation.partySize,
    startsAt: reservation.startsAt,
    endsAt: reservation.endsAt,
    durationMinutes: reservation.durationMinutes,
    priceCents: reservation.priceCents,
    paymentStatus: reservation.paymentStatus,
    status: reservation.status,
    vipAddon: reservation.vipAddon,
    vipBookingKind: reservation.vipBookingKind,
  };
}

function modificationBlockedReason(reservation: Reservation): string | null {
  if (!MODIFIABLE_STATUSES.has(reservation.status)) {
    return "This reservation can no longer be modified online.";
  }
  if (reservation.bookingType !== "karaoke" && reservation.bookingType !== "vip") {
    return "This reservation type cannot be modified online.";
  }
  return null;
}

async function getReservation(id: string): Promise<{
  reservation: Reservation | null;
  demo: boolean;
}> {
  if (!isSupabaseConfigured()) {
    return { reservation: demoGetReservation(id), demo: true };
  }

  const { data, error } = await createAdminClient()
    .from("reservations")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return {
    reservation: data ? rowToReservation(data as ReservationRow) : null,
    demo: false,
  };
}

async function listExistingForDay(
  dayIso: string,
  resourceCode: string,
  demo: boolean,
): Promise<Reservation[]> {
  if (demo) {
    return demoListReservations(dayIso).filter(
      (reservation) => reservation.resourceCode === resourceCode,
    );
  }

  const { start, end } = venueDayQueryBounds(dayIso);
  const { data, error } = await createAdminClient()
    .from("reservations")
    .select("*")
    .eq("resource_code", resourceCode)
    .gte("starts_at", start)
    .lte("starts_at", end);

  if (error) throw new Error(error.message);
  return filterRowsByVenueDay((data ?? []) as ReservationRow[], dayIso).map(
    (row) => rowToReservation(row),
  );
}

export async function loadCustomerModifyReservation(
  id: string,
  token: string,
  date?: string | null,
): Promise<CustomerModifyPayload> {
  const { reservation, demo } = await getReservation(id);
  if (!reservation) {
    throw new Error("Reservation not found");
  }
  assertToken(reservation, token);

  const day = (date || reservationDayInVenue(reservation.startsAt)).slice(0, 10);
  const blockedReason = modificationBlockedReason(reservation);
  const existing = blockedReason
    ? []
    : await listExistingForDay(day, reservation.resourceCode, demo);
  const slots = blockedReason
    ? []
    : availableSlotsForResource(
        day,
        reservation.resourceCode,
        reservation.durationMinutes,
        existing,
        { excludeReservationId: reservation.id },
      );

  return {
    reservation: toCustomerReservation(reservation),
    date: day,
    slots,
    modifiable: !blockedReason,
    reason: blockedReason,
  };
}

export async function modifyReservationTime(
  id: string,
  token: string,
  startsAt: string,
): Promise<CustomerModifyPayload> {
  const { reservation, demo } = await getReservation(id);
  if (!reservation) {
    throw new Error("Reservation not found");
  }
  assertToken(reservation, token);

  const blockedReason = modificationBlockedReason(reservation);
  if (blockedReason) throw new Error(blockedReason);

  const nextStartsAt = new Date(startsAt);
  if (Number.isNaN(nextStartsAt.getTime())) {
    throw new Error("Choose a valid start time");
  }

  const nextEndsAt = addMinutes(
    nextStartsAt,
    reservation.durationMinutes,
  ).toISOString();
  const day = reservationDayInVenue(nextStartsAt.toISOString());
  const existing = await listExistingForDay(day, reservation.resourceCode, demo);
  const available = availableSlotsForResource(
    day,
    reservation.resourceCode,
    reservation.durationMinutes,
    existing,
    { excludeReservationId: reservation.id },
  );

  if (!available.some((slot) => slot.startsAt === nextStartsAt.toISOString())) {
    if (
      overlapsExisting(
        existing,
        reservation.resourceCode,
        nextStartsAt.toISOString(),
        nextEndsAt,
        reservation.id,
      )
    ) {
      throw new Error(
        "That time is no longer available, including the 20-minute room reset",
      );
    }
    throw new Error("Choose one of the available times");
  }

  const durationMinutes = reservation.durationMinutes;
  let updated: Reservation;
  if (demo) {
    updated =
      demoUpdateReservation(reservation.id, {
        startsAt: nextStartsAt.toISOString(),
        endsAt: nextEndsAt,
        durationMinutes,
      }) ?? reservation;
  } else {
    const { data, error } = await createAdminClient()
      .from("reservations")
      .update({
        starts_at: nextStartsAt.toISOString(),
        ends_at: nextEndsAt,
        duration_minutes: durationMinutes,
        gotab_sync_status: "modified_by_guest",
      })
      .eq("id", reservation.id)
      .select("*")
      .single();

    if (error) throw new Error(error.message);
    updated = rowToReservation(data as ReservationRow);
  }

  return loadCustomerModifyReservation(
    updated.id,
    reservationModifyToken(updated),
    reservationDayInVenue(updated.startsAt),
  );
}
