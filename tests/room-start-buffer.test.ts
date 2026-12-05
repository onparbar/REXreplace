import { expect, it } from "vitest";
import { assertRoomStartAvailable, RoomStartBufferConflictError } from "@/lib/booking/room-start-buffer";
import { reservation } from "./support/reservation";

const start = "2026-12-05T23:08:00Z", end = "2026-12-06T00:08:00Z";
const previous = reservation({ resourceCode: "P", startsAt: "2026-12-05T22:00:00Z", endsAt: "2026-12-05T23:00:00Z" });
it("requires a manager for a shortened reset gap before the new start", () => {
  expect(() => assertRoomStartAvailable([previous], "P", start, end)).toThrow(RoomStartBufferConflictError);
  expect(() => assertRoomStartAvailable([previous], "P", start, end, true)).not.toThrow();
});
it("allows the manager to shorten the gap before a later booking, but never actual overlap", () => {
  const next = { ...previous, startsAt: "2026-12-06T00:15:00Z", endsAt: "2026-12-06T01:15:00Z" };
  expect(() => assertRoomStartAvailable([next], "P", start, end)).toThrow(RoomStartBufferConflictError);
  expect(() => assertRoomStartAvailable([next], "P", start, end, true)).not.toThrow();
  for (const r of [{ ...previous, endsAt: "2026-12-05T23:09:00Z" }, { ...next, startsAt: "2026-12-06T00:07:00Z" }]) {
    expect(() => assertRoomStartAvailable([r], "P", start, end, true)).toThrow("actual reservation");
  }
});
it("leaves unrelated rooms, cancellations, and the full 20-minute gap alone", () => {
  for (const r of [{ ...previous, resourceCode: "DI" }, { ...previous, status: "cancelled" as const }, { ...previous, endsAt: "2026-12-05T22:48:00Z" }]) {
    expect(() => assertRoomStartAvailable([r], "P", start, end)).not.toThrow();
  }
});
