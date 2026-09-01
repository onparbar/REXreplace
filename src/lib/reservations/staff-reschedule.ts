import { addMinutes, parseISO } from "date-fns";
import { resourceByCode, type ResourceDef } from "@/lib/constants";
import { intervalFitsVenueHours } from "@/lib/reservations/availability";
import type { Reservation } from "@/lib/types/reservation";
import { operatingDayInVenue } from "@/lib/venue-time";
import { vipStartPolicyError } from "@/lib/vip-booking-policy";

export const STAFF_RESCHEDULE_STEP_MINUTES = 10;

const NON_LOCAL_ID_PREFIXES = ["live-singa-", "tripleseat-"];

export type StaffRescheduleInput = {
  resourceCode: string;
  startsAt: string;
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

export function canStaffDragReservation(
  reservation: Reservation,
  now = new Date(),
): boolean {
  return (
    isLocalReservation(reservation) &&
    reservation.paymentStatus === "paid" &&
    reservation.status === "confirmed" &&
    parseISO(reservation.startsAt) > now
  );
}

export function canStaffDropReservationInResource(
  reservation: Reservation,
  resourceCode: string,
): boolean {
  const target = resourceByCode(resourceCode);
  if (!target || target.bookingType !== reservation.bookingType) return false;
  if (reservation.bookingType === "karaoke") {
    return target.code === reservation.resourceCode;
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
    starts.getUTCMinutes() % STAFF_RESCHEDULE_STEP_MINUTES !== 0
  ) {
    throw new StaffRescheduleValidationError(
      "Choose a valid time in 10-minute increments",
    );
  }
  if (starts <= now) {
    throw new StaffRescheduleValidationError(
      "Reservations cannot be moved into the past",
    );
  }

  const operatingDay = operatingDayInVenue(reservation.startsAt);
  if (operatingDayInVenue(starts.toISOString()) !== operatingDay) {
    throw new StaffRescheduleValidationError(
      "Drag within this calendar day; use the reservation editor to change dates",
    );
  }

  const durationMinutes = reservation.durationMinutes;
  if (!Number.isInteger(durationMinutes) || durationMinutes <= 0) {
    throw new StaffRescheduleValidationError(
      "This reservation has an invalid duration",
    );
  }
  const ends = addMinutes(starts, durationMinutes);
  if (
    !intervalFitsVenueHours(
      operatingDay,
      starts.toISOString(),
      ends.toISOString(),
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
