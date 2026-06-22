import { addMinutes, areIntervalsOverlapping, parseISO } from "date-fns";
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
