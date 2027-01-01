import {
  addMinutes,
  areIntervalsOverlapping,
  parseISO,
} from "date-fns";
import type { Reservation } from "@/lib/types/reservation";
import {
  formatVenueTime,
  operatingDayInVenue,
  operatingDayNowInVenue,
  venueDateTimeToUtc,
} from "@/lib/venue-time";
import { bookingClosingTime, bookingOpeningTime } from "@/lib/reservations/venue-hours";
import { resourceByCode } from "@/lib/constants";
import { vipStartPolicyError } from "@/lib/vip-booking-policy";
import { ROOM_CLEANING_MINUTES } from "@/lib/room-cleaning-shared";

export const CLEANING_BUFFER_MINUTES = ROOM_CLEANING_MINUTES;
export const CHECKOUT_HOLD_MINUTES = 10;

export function reservationBlocksAvailability(
  reservation: Reservation,
  now = new Date(),
): boolean {
  if (["confirmed", "checked_in"].includes(reservation.status)) return true;
  if (reservation.status !== "pending_payment") return false;
  if (reservation.paymentStatus === "paid") return true;

  const createdAt = parseISO(reservation.createdAt).getTime();
  if (Number.isNaN(createdAt)) return true;
  return now.getTime() < createdAt + CHECKOUT_HOLD_MINUTES * 60_000;
}

export function overlapsExisting(
  existing: Reservation[],
  resourceCode: string,
  startsAt: string,
  endsAt: string,
  excludeId?: string,
): boolean {
  const start = parseISO(startsAt);
  const end = parseISO(endsAt);
  return existing.some((r) => {
    if (excludeId && r.id === excludeId) return false;
    if (excludeId && r.id.startsWith("tripleseat-") && r.confirmationCode === `EVENT-vip-${excludeId}`) return false;
    if (r.resourceCode !== resourceCode) return false;
    if (!reservationBlocksAvailability(r)) return false;
    return areIntervalsOverlapping(
      { start, end },
      {
        start: addMinutes(parseISO(r.startsAt), -CLEANING_BUFFER_MINUTES),
        end: addMinutes(parseISO(r.endsAt), CLEANING_BUFFER_MINUTES),
      },
    );
  });
}

export function timeSlotsForDay(
  dayIso: string,
  openHour: number | Date = 11,
  closeHour: number | Date = 23,
  stepMinutes = 10,
): Date[] {
  const slots: Date[] = [];
  const base = openHour instanceof Date ? openHour : venueDateTimeToUtc(dayIso, openHour);
  const end = closeHour instanceof Date
    ? closeHour
    : venueDateTimeToUtc(dayIso, closeHour);
  let cur = base;
  while (cur < end) {
    slots.push(new Date(cur));
    cur = addMinutes(cur, stepMinutes);
  }
  return slots;
}

export type AvailableSlot = {
  startsAt: string;
  label: string;
};

export type BookingSlot = AvailableSlot & {
  available: boolean;
};

export type DatedAvailableSlot = AvailableSlot & {
  date: string;
};

export function intervalFitsVenueHours(
  dayIso: string,
  startsAt: string,
  endsAt: string,
  options?: {
    openHour?: number;
    closeHour?: number;
    bookingType?: Reservation["bookingType"];
  },
): boolean {
  const start = parseISO(startsAt);
  const end = parseISO(endsAt);
  if (
    Number.isNaN(start.getTime()) ||
    Number.isNaN(end.getTime()) ||
    end <= start
  ) {
    return false;
  }

  const openingTime = bookingOpeningTime(dayIso, options?.bookingType);
  const openLimit = options?.openHour === undefined
    ? openingTime
    : new Date(Math.max(openingTime.getTime(), venueDateTimeToUtc(dayIso, options.openHour).getTime()));
  const closingTime = bookingClosingTime(dayIso, options?.bookingType);
  const closeLimit = options?.closeHour === undefined
    ? closingTime
    : new Date(Math.min(
        closingTime.getTime(),
        venueDateTimeToUtc(dayIso, options.closeHour).getTime(),
      ));
  return (
    start >= openLimit &&
    end <= closeLimit &&
    operatingDayInVenue(startsAt) === dayIso
  );
}

function addIsoDays(dayIso: string, days: number): string {
  const date = new Date(`${dayIso}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function bookingSlotsForResource(
  dayIso: string,
  resourceCode: string,
  durationMinutes: number,
  existing: Reservation[],
  options?: {
    openHour?: number;
    closeHour?: number;
    stepMinutes?: number;
    excludeReservationId?: string;
    minimumLeadMinutes?: number;
  },
): BookingSlot[] {
  const resource = resourceByCode(resourceCode);
  const openingTime = bookingOpeningTime(dayIso, resource?.bookingType);
  const openLimit = options?.openHour === undefined
    ? openingTime
    : new Date(Math.max(openingTime.getTime(), venueDateTimeToUtc(dayIso, options.openHour).getTime()));
  const closingTime = bookingClosingTime(dayIso, resource?.bookingType);
  const closeLimit = options?.closeHour === undefined
    ? closingTime
    : new Date(Math.min(
        closingTime.getTime(),
        venueDateTimeToUtc(dayIso, options.closeHour).getTime(),
      ));
  const stepMinutes = options?.stepMinutes ?? 10;
  const slots = timeSlotsForDay(dayIso, openLimit, closeLimit, stepMinutes);
  const now = new Date();
  const isVip = resource?.bookingType === "vip";
  const isToday = operatingDayNowInVenue() === dayIso;
  const dayReservations = existing.filter(
    (r) =>
      r.resourceCode === resourceCode &&
      reservationBlocksAvailability(r, now) &&
      operatingDayInVenue(r.startsAt) === dayIso,
  );

  // Keep the normal ten-minute grid, but also offer the first and last
  // bookable five-minute marks bordering a turnover (e.g. 7:15 after 7:00).
  if (stepMinutes === 10 && dayReservations.length) {
    const times = new Set(slots.map(slot => slot.getTime()));
    const stepMs = 5 * 60_000;
    for (const reservation of dayReservations) {
      if (reservation.id === options?.excludeReservationId) continue;
      const before = Date.parse(reservation.startsAt) - (durationMinutes + CLEANING_BUFFER_MINUTES) * 60_000;
      const after = Date.parse(reservation.endsAt) + CLEANING_BUFFER_MINUTES * 60_000;
      for (const time of [Math.floor(before / stepMs) * stepMs, Math.ceil(after / stepMs) * stepMs]) {
        if (time >= openLimit.getTime() && time < closeLimit.getTime() && !times.has(time)) {
          times.add(time);
          slots.push(new Date(time));
        }
      }
    }
    slots.sort((a, b) => a.getTime() - b.getTime());
  }

  return slots.flatMap((slot) => {
    if (isToday && slot <= now) return [];
    if (
      !isVip &&
      options?.minimumLeadMinutes !== undefined &&
      slot < new Date(now.getTime() + options.minimumLeadMinutes * 60_000)
    ) {
      return [];
    }
    if (
      isVip &&
      vipStartPolicyError(slot, dayIso, {
        now,
        minimumLeadMinutes: options?.minimumLeadMinutes,
      })
    ) {
      return [];
    }

    const startsAt = slot.toISOString();
    const endsAt = addMinutes(slot, durationMinutes).toISOString();
    if (parseISO(endsAt) > closeLimit) return [];

    return [{
      startsAt,
      label: formatVenueTime(slot),
      available: !overlapsExisting(
        dayReservations,
        resourceCode,
        startsAt,
        endsAt,
        options?.excludeReservationId,
      ),
    }];
  });
}

export function availableSlotsForResource(
  dayIso: string,
  resourceCode: string,
  durationMinutes: number,
  existing: Reservation[],
  options?: {
    openHour?: number;
    closeHour?: number;
    stepMinutes?: number;
    excludeReservationId?: string;
    minimumLeadMinutes?: number;
  },
): AvailableSlot[] {
  return bookingSlotsForResource(
    dayIso,
    resourceCode,
    durationMinutes,
    existing,
    options,
  )
    .filter((slot) => slot.available)
    .map(({ startsAt, label }) => ({ startsAt, label }));
}

export function nextAvailableSlotForResource(
  afterDayIso: string,
  searchDays: number,
  resourceCode: string,
  durationMinutes: number,
  existing: Reservation[],
): DatedAvailableSlot | null {
  for (let offset = 1; offset <= searchDays; offset += 1) {
    const date = addIsoDays(afterDayIso, offset);
    const slot = availableSlotsForResource(
      date,
      resourceCode,
      durationMinutes,
      existing,
    )[0];
    if (slot) return { ...slot, date };
  }
  return null;
}
