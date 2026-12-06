import { expect, it } from "vitest";
import { assertRoomStartAvailable, RoomStartBufferConflictError, roomStartBufferConflicts, roomStartReviewKey } from "@/lib/booking/room-start-buffer";
import { reservation } from "./support/reservation";

const start = "2026-12-05T23:08:00Z", end = "2026-12-06T00:08:00Z";
const previous = reservation({ resourceCode: "P", startsAt: "2026-12-05T22:00:00Z", endsAt: "2026-12-05T23:00:00Z" });
const approve = (rows: ReturnType<typeof reservation>[]) => roomStartReviewKey(roomStartBufferConflicts(rows, "P", start, end));
it("requires explicit staff confirmation of a shortened reset gap", () => {
  expect(() => assertRoomStartAvailable([previous], "P", start, end)).toThrow(RoomStartBufferConflictError);
  expect(() => assertRoomStartAvailable([previous], "P", start, end, true, approve([previous]))).not.toThrow();
});
it("allows reviewed overlaps as well as buffer warnings, but never a standalone override boolean", () => {
  const next = { ...previous, startsAt: "2026-12-06T00:15:00Z", endsAt: "2026-12-06T01:15:00Z" };
  expect(() => assertRoomStartAvailable([next], "P", start, end)).toThrow(RoomStartBufferConflictError);
  expect(() => assertRoomStartAvailable([next], "P", start, end, true, approve([next]))).not.toThrow();
  for (const r of [{ ...previous, endsAt: "2026-12-05T23:09:00Z" }, { ...next, startsAt: "2026-12-06T00:07:00Z" }]) {
    expect(() => assertRoomStartAvailable([r], "P", start, end, true)).toThrow(RoomStartBufferConflictError);
    expect(() => assertRoomStartAvailable([r], "P", start, end, true, approve([r]))).not.toThrow();
  }
});
it("requires a new confirmation if the schedule changed and shows the actual overlap", () => {
  const event = { ...previous, id: "tripleseat-event", endsAt: "2026-12-05T23:38:00Z" };
  expect(roomStartBufferConflicts([event], "P", start, end)[0]).toMatchObject({ source: "EventHost", kind: "overlap", overlapMinutes: 30 });
  expect(() => assertRoomStartAvailable([{ ...event, endsAt: end }], "P", start, end, true, approve([event]))).toThrow(RoomStartBufferConflictError);
});
it("leaves unrelated rooms, cancellations, and the full 20-minute gap alone", () => {
  for (const r of [{ ...previous, resourceCode: "DI" }, { ...previous, status: "cancelled" as const }, { ...previous, endsAt: "2026-12-05T22:48:00Z" }]) {
    expect(() => assertRoomStartAvailable([r], "P", start, end)).not.toThrow();
  }
});
