import {
  addMinutes,
  areIntervalsOverlapping,
  parseISO,
} from "date-fns";
import type { Reservation } from "@/lib/types/reservation";
import {
  formatVenueTime,
  reservationDayInVenue,
  todayInVenue,
  venueDateTimeToUtc,
} from "@/lib/venue-time";

const ACTIVE_STATUSES = new Set([
  "pending_payment",
  "confirmed",
  "checked_in",
]);

export const CLEANING_BUFFER_MINUTES = 20;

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
    if (r.resourceCode !== resourceCode) return false;
    if (!ACTIVE_STATUSES.has(r.status)) return false;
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
  openHour = 11,
  closeHour = 23,
  stepMinutes = 10,
): Date[] {
  const slots: Date[] = [];
  const base = venueDateTimeToUtc(dayIso, openHour);
  const end = venueDateTimeToUtc(dayIso, closeHour);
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
  },
): AvailableSlot[] {
  const openHour = options?.openHour ?? 11;
  const closeHour = options?.closeHour ?? 23;
  const stepMinutes = options?.stepMinutes ?? 10;
  const slots = timeSlotsForDay(dayIso, openHour, closeHour, stepMinutes);
  const now = new Date();
  const isToday = todayInVenue() === dayIso;
  const dayReservations = existing.filter(
    (r) =>
      r.resourceCode === resourceCode &&
      ACTIVE_STATUSES.has(r.status) &&
      reservationDayInVenue(r.startsAt) === dayIso,
  );

  const available: AvailableSlot[] = [];

  for (const slot of slots) {
    if (isToday && slot <= now) continue;

    const startsAt = slot.toISOString();
    const endsAt = addMinutes(slot, durationMinutes).toISOString();
    const endTime = parseISO(endsAt);
    const closeLimit = venueDateTimeToUtc(dayIso, closeHour);
    if (endTime > closeLimit) continue;
    if (
      !overlapsExisting(
        dayReservations,
        resourceCode,
        startsAt,
        endsAt,
        options?.excludeReservationId,
      )
    ) {
      available.push({
        startsAt,
        label: formatVenueTime(slot),
      });
    }
  }

  return available;
}
