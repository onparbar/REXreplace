import { overlapsExisting } from "@/lib/reservations/availability";
import type { Reservation } from "@/lib/types/reservation";

export type RoomStartBufferConflict = { id: string; label: string; startsAt: string; endsAt: string };

export class RoomStartBufferConflictError extends Error {
  constructor(public conflicts: RoomStartBufferConflict[]) {
    super("This start conflicts with the 20-minute room reset. A manager can review a buffer-only override.");
  }
}

export function roomStartBufferConflicts(existing: Reservation[], room: string, start: string, end: string): RoomStartBufferConflict[] {
  return existing.filter(r => overlapsExisting([r], room, start, end)).map(r => ({
    id: r.id, label: r.resourceName, startsAt: r.startsAt, endsAt: r.endsAt,
  }));
}

export function assertRoomStartAvailable(existing: Reservation[], room: string, start: string, end: string, override = false) {
  const conflicts = roomStartBufferConflicts(existing, room, start, end);
  if (conflicts.some(r => Date.parse(start) < Date.parse(r.endsAt) && Date.parse(end) > Date.parse(r.startsAt))) {
    throw new Error("This start overlaps an actual reservation. The buffer override cannot be used.");
  }
  if (conflicts.length && !override) throw new RoomStartBufferConflictError(conflicts);
}
