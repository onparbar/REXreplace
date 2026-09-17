import { CLEANING_BUFFER_MINUTES, reservationBlocksAvailability } from "@/lib/reservations/availability";
import type { Reservation } from "@/lib/types/reservation";
import { operatingDayInVenue } from "@/lib/venue-time";

export function isEventHostReservation(row: Reservation): boolean {
  return row.gotabSyncStatus === "external_schedule" || row.id.startsWith("tripleseat-");
}

export function isStaffEventReservation(row: Reservation): boolean {
  return row.gotabSyncStatus === "staff_event_booking" &&
    !row.gotabTabUuid && !row.gotabDepositTabUuid;
}

function eventName(row: Reservation): string {
  return row.guestName.trim().replace(/\s*\(large group event\)\s*$/i, "")
    .replace(/\s+/g, " ").toLowerCase();
}

function sameWindow(a: Reservation, b: Reservation): boolean {
  const start = Date.parse(a.startsAt);
  const end = Date.parse(a.endsAt);
  return Number.isFinite(start) && Number.isFinite(end) &&
    a.resourceCode === b.resourceCode && start === Date.parse(b.startsAt) &&
    end === Date.parse(b.endsAt);
}

function isBookingEcho(local: Reservation, imported: Reservation): boolean {
  // EventHost can return our VIP prep entries with their original booking ID.
  return imported.confirmationCode === `EVENT-vip-${local.id}`;
}

export function mergeScheduleReservations(local: Reservation[], imported: Reservation[]): Reservation[] {
  return [...local, ...imported.filter((external) => !local.some((row) =>
    row.paymentStatus === "paid" && reservationBlocksAvailability(row) &&
    sameWindow(row, external) && (
      isBookingEcho(row, external) ||
      (isStaffEventReservation(row) && eventName(row) !== "" && eventName(row) === eventName(external))
    ),
  ))].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || a.id.localeCompare(b.id));
}

export type ScheduleIssue = {
  kind: "timing_difference" | "overlap" | "cleaning_buffer";
  first: Reservation;
  second: Reservation;
};

export function scheduleIssues(rows: Reservation[]): ScheduleIssue[] {
  const active = rows.filter((row) => row.paymentStatus === "paid" &&
    reservationBlocksAvailability(row) && !row.id.startsWith("live-singa-"));
  const issues: ScheduleIssue[] = [];
  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i];
      const b = active[j];
      if (a.id === b.id || a.resourceCode !== b.resourceCode) continue;
      const [first, second] = Date.parse(a.startsAt) <= Date.parse(b.startsAt) ? [a, b] : [b, a];
      const gap = Date.parse(second.startsAt) - Date.parse(first.endsAt);
      if (!Number.isFinite(gap)) continue;
      const external = isEventHostReservation(a) ? a : isEventHostReservation(b) ? b : null;
      const local = external === a ? b : a;
      const sameEvent = external && (
        isBookingEcho(local, external) ||
        (isStaffEventReservation(local) && eventName(local) !== "" && eventName(local) === eventName(external) &&
          operatingDayInVenue(local.startsAt) === operatingDayInVenue(external.startsAt))
      );
      if (!sameEvent && gap >= CLEANING_BUFFER_MINUTES * 60_000) continue;
      issues.push({ kind: sameEvent ? "timing_difference" : gap < 0 ? "overlap" : "cleaning_buffer", first, second });
    }
  }
  return issues;
}

export function timelineLanes(rows: Reservation[]): { lanes: Map<string, number>; count: number } {
  const lanes = new Map<string, number>();
  const ends: number[] = [];
  for (const row of [...rows].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || a.id.localeCompare(b.id))) {
    const start = Date.parse(row.startsAt);
    const end = Date.parse(row.endsAt);
    let lane = ends.findIndex((value) => value <= start);
    if (lane < 0) lane = ends.length;
    ends[lane] = end;
    lanes.set(row.id, lane);
  }
  return { lanes, count: Math.max(1, ends.length) };
}
