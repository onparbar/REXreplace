import { overlapsExisting } from "@/lib/reservations/availability";
import type { Reservation } from "@/lib/types/reservation";

export type RoomStartBufferConflict = { id: string; label: string; startsAt: string; endsAt: string;
  source?: "EventHost" | "Booking"; kind?: "overlap" | "buffer"; overlapMinutes?: number; cleaningGapMinutes?: number };

export class RoomStartBufferConflictError extends Error {
  constructor(public conflicts: RoomStartBufferConflict[], public startsAt?: string, public endsAt?: string) {
    super("Review the reservation overlap or cleaning-buffer warning before starting this room.");
  }
}

export function roomStartBufferConflicts(existing: Reservation[], room: string, start: string, end: string): RoomStartBufferConflict[] {
  return existing.filter(r => overlapsExisting([r], room, start, end)).map(r => ({
    id: r.id, label: `${r.resourceName} - ${r.guestName}`, startsAt: r.startsAt, endsAt: r.endsAt,
    source: r.id.startsWith("tripleseat-") || r.notes?.includes("EVENTHOST_ROOM_START:") ? "EventHost" : "Booking",
    kind: Date.parse(start) < Date.parse(r.endsAt) && Date.parse(end) > Date.parse(r.startsAt) ? "overlap" : "buffer",
    overlapMinutes: Math.max(0, Math.ceil((Math.min(Date.parse(end), Date.parse(r.endsAt)) - Math.max(Date.parse(start), Date.parse(r.startsAt))) / 60_000)),
    cleaningGapMinutes: Math.max(0, Math.floor(Math.max(Date.parse(start) - Date.parse(r.endsAt), Date.parse(r.startsAt) - Date.parse(end)) / 60_000)),
  }));
}

export function roomStartReviewKey(conflicts: RoomStartBufferConflict[]): string {
  return JSON.stringify(conflicts.map(c => [c.id, c.startsAt, c.endsAt, c.label, c.source ?? "", c.kind ?? ""]).sort((a, b) => a[0].localeCompare(b[0])));
}

export function assertRoomStartAvailable(existing: Reservation[], room: string, start: string, end: string, override = false, reviewedKey?: string) {
  const conflicts = roomStartBufferConflicts(existing, room, start, end);
  if (conflicts.length && (!override || reviewedKey !== roomStartReviewKey(conflicts))) throw new RoomStartBufferConflictError(conflicts, start, end);
  return conflicts;
}
