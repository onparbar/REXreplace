import { addMinutes, parseISO } from "date-fns";
import { resourceByCode, type ResourceDef } from "@/lib/constants";
import { intervalFitsVenueHours } from "@/lib/reservations/availability";
import type { Reservation } from "@/lib/types/reservation";
import { operatingDayInVenue } from "@/lib/venue-time";
import { vipStartPolicyError } from "@/lib/vip-booking-policy";
import { singaEarliestCheckInAt } from "@/lib/reservations/codes";

export const STAFF_RESCHEDULE_STEP_MINUTES = 5;

const NON_LOCAL_ID_PREFIXES = ["live-singa-", "tripleseat-"];

export type StaffRescheduleInput = {
  resourceCode: string;
  startsAt: string;
  endsAt?: string;
};

export type StaffReschedulePlan = {
  resource: ResourceDef;
  resourceCode: string;
  startsAt: string;
  endsAt: string;
  durationMinutes: number;
  operatingDay: string;
};

export class StaffRescheduleValidationError extends Error {}

function isLocalReservation(reservation: Reservation): boolean {
  return !NON_LOCAL_ID_PREFIXES.some((prefix) =>
    reservation.id.startsWith(prefix),
  );
}

export function isLiveKaraokeTransfer(reservation: Reservation, now = new Date()): boolean {
  return isLocalReservation(reservation) && reservation.bookingType === "karaoke" &&
    reservation.paymentStatus === "paid" && reservation.status === "checked_in" &&
    parseISO(reservation.endsAt) > now;
}

export function canStaffDragReservation(
  reservation: Reservation,
  now = new Date(),
): boolean {
  if (isLiveKaraokeTransfer(reservation, now)) return true;
  return (
    isLocalReservation(reservation) &&
    reservation.paymentStatus === "paid" &&
    reservation.status === "confirmed" &&
    (reservation.bookingType === "karaoke" ? singaEarliestCheckInAt(reservation.startsAt) : parseISO(reservation.startsAt)) > now
  );
}

export function canStaffDropReservationInResource(
  reservation: Reservation,
  resourceCode: string,
): boolean {
  const target = resourceByCode(resourceCode);
  if (!target || target.bookingType !== reservation.bookingType) return false;
  if (reservation.bookingType === "karaoke") {
    return target.code === reservation.resourceCode || reservation.status === "checked_in";
  }
  return target.bookingType === "vip";
}

export function buildStaffReschedulePlan(
  reservation: Reservation,
  input: StaffRescheduleInput,
  now = new Date(),
): StaffReschedulePlan {
  if (!isLocalReservation(reservation)) {
    throw new StaffRescheduleValidationError(
      "Imported EventHost and live Singa blocks cannot be moved here",
    );
  }
  if (reservation.paymentStatus !== "paid") {
    throw new StaffRescheduleValidationError(
      "Only paid reservations can be moved",
    );
  }
  if (isLiveKaraokeTransfer(reservation, now)) {
    const resource = resourceByCode(input.resourceCode.trim());
    if (!resource || resource.bookingType !== "karaoke") {
      throw new StaffRescheduleValidationError("A running karaoke booking can only move to another karaoke room");
    }
    if (Date.parse(input.startsAt) !== Date.parse(reservation.startsAt) ||
      (input.endsAt !== undefined && Date.parse(input.endsAt) !== Date.parse(reservation.endsAt))) {
      throw new StaffRescheduleValidationError("A running room transfer keeps the original reservation times");
    }
    if (reservation.partySize > resource.capacityMax || reservation.partySize < resource.capacityMin) {
      throw new StaffRescheduleValidationError(`${resource.name} does not fit this party size`);
    }
    return { resource, resourceCode: resource.code, startsAt: reservation.startsAt,
      endsAt: reservation.endsAt, durationMinutes: reservation.durationMinutes,
      operatingDay: operatingDayInVenue(reservation.startsAt) };
  }
  if (reservation.status !== "confirmed") {
    throw new StaffRescheduleValidationError(
      "Only upcoming reservations that have not started can be moved",
    );
  }

  const originalStart = parseISO(reservation.startsAt);
  if (Number.isNaN(originalStart.getTime()) || originalStart <= now) {
    throw new StaffRescheduleValidationError(
      "This reservation has already started and cannot be moved",
    );
  }
  if (reservation.bookingType === "karaoke" && singaEarliestCheckInAt(reservation.startsAt) <= now) {
    throw new StaffRescheduleValidationError("The guest check-in window has opened. Use the live room controls instead of moving this booking.");
  }

  const resourceCode = input.resourceCode.trim();
  const resource = resourceByCode(resourceCode);
  if (!resource || !canStaffDropReservationInResource(reservation, resourceCode)) {
    throw new StaffRescheduleValidationError(
      reservation.bookingType === "vip"
        ? "VIP bookings can only move between VIP 1 and VIP 2"
        : "Karaoke bookings must stay in their originally assigned room",
    );
  }
  if (
    reservation.partySize < resource.capacityMin ||
    reservation.partySize > resource.capacityMax
  ) {
    throw new StaffRescheduleValidationError(
      `${resource.name} does not fit this party size`,
    );
  }

  const starts = parseISO(input.startsAt);
  if (
    Number.isNaN(starts.getTime()) ||
    starts.getUTCSeconds() !== 0 ||
    starts.getUTCMilliseconds() !== 0 ||
    (input.endsAt === undefined && starts.getUTCMinutes() % STAFF_RESCHEDULE_STEP_MINUTES !== 0)
  ) {
    throw new StaffRescheduleValidationError(
      `Choose a valid time in ${STAFF_RESCHEDULE_STEP_MINUTES}-minute increments`,
    );
  }
  if (starts <= now || (reservation.bookingType === "karaoke" && singaEarliestCheckInAt(starts.toISOString()) <= now)) {
    throw new StaffRescheduleValidationError(
      "Choose a future time; a karaoke start must be more than 5 minutes away",
    );
  }

  const operatingDay = operatingDayInVenue(starts.toISOString());
  if (input.endsAt === undefined && operatingDay !== operatingDayInVenue(reservation.startsAt)) {
    throw new StaffRescheduleValidationError(
      "Drag within this calendar day; use the reservation editor to change dates",
    );
  }

  const ends = input.endsAt === undefined ? addMinutes(starts, reservation.durationMinutes) : parseISO(input.endsAt);
  if (Number.isNaN(ends.getTime()) || ends.getUTCSeconds() !== 0 || ends.getUTCMilliseconds() !== 0) {
    throw new StaffRescheduleValidationError("Choose a valid end time");
  }
  const durationMinutes = input.endsAt === undefined ? reservation.durationMinutes : (ends.getTime() - starts.getTime()) / 60_000;
  if (!Number.isInteger(durationMinutes) || durationMinutes <= 0) {
    throw new StaffRescheduleValidationError(
      "This reservation has an invalid duration",
    );
  }
  if (input.endsAt !== undefined && (durationMinutes < 5 || durationMinutes > 360)) {
    throw new StaffRescheduleValidationError("The edited reservation must be between 5 minutes and 6 hours");
  }
  if (
    !intervalFitsVenueHours(
      operatingDay,
      starts.toISOString(),
      ends.toISOString(),
      { bookingType: resource.bookingType },
    )
  ) {
    throw new StaffRescheduleValidationError(
      "The moved reservation must fit within venue hours",
    );
  }

  if (resource.bookingType === "vip") {
    const policyError = vipStartPolicyError(starts, operatingDay, {
      now,
      minimumLeadMinutes: 0,
    });
    if (policyError) throw new StaffRescheduleValidationError(policyError);
  }

  return {
    resource,
    resourceCode: resource.code,
    startsAt: starts.toISOString(),
    endsAt: ends.toISOString(),
    durationMinutes,
    operatingDay,
  };
}
