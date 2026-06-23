import {
  addMinutes,
  areIntervalsOverlapping,
  format,
  parseISO,
  setHours,
  setMinutes,
  startOfDay,
} from "date-fns";
import type { Reservation } from "@/lib/types/reservation";

const ACTIVE_STATUSES = new Set([
  "pending_payment",
  "confirmed",
  "checked_in",
]);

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
      { start: parseISO(r.startsAt), end: parseISO(r.endsAt) },
    );
  });
}

export function timeSlotsForDay(
  day: Date,
  openHour = 12,
  closeHour = 23,
  stepMinutes = 10,
): Date[] {
  const slots: Date[] = [];
  const base = new Date(day);
  base.setHours(openHour, 0, 0, 0);
  const end = new Date(day);
  end.setHours(closeHour, 0, 0, 0);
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
  options?: { openHour?: number; closeHour?: number; stepMinutes?: number },
): AvailableSlot[] {
  const openHour = options?.openHour ?? 12;
  const closeHour = options?.closeHour ?? 23;
  const stepMinutes = options?.stepMinutes ?? 10;
  const day = parseISO(`${dayIso}T12:00:00`);
  const slots = timeSlotsForDay(day, openHour, closeHour, stepMinutes);
  const dayReservations = existing.filter(
    (r) =>
      r.resourceCode === resourceCode &&
      ACTIVE_STATUSES.has(r.status) &&
      format(parseISO(r.startsAt), "yyyy-MM-dd") === dayIso,
  );

  const available: AvailableSlot[] = [];

  for (const slot of slots) {
    const startsAt = slot.toISOString();
    const endsAt = addMinutes(slot, durationMinutes).toISOString();
    const endTime = parseISO(endsAt);
    const closeLimit = setMinutes(setHours(startOfDay(day), closeHour), 0);
    if (endTime > closeLimit) continue;
    if (!overlapsExisting(dayReservations, resourceCode, startsAt, endsAt)) {
      available.push({
        startsAt,
        label: format(slot, "h:mm a"),
      });
    }
  }

  return available;
}
