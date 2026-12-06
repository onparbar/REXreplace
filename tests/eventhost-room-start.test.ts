import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { reservation } from "./support/reservation";
import { roomStartBufferConflicts, roomStartReviewKey } from "@/lib/booking/room-start-buffer";
import { PARTY_ROOM_PREVIEW_PRICING } from "@/lib/pricing-config";
const mocks = vi.hoisted(() => ({ schedule: vi.fn(), start: vi.fn() }));
vi.mock("@/lib/entertainment-schedule/client", () => ({ getImportedSchedule: mocks.schedule, mergeImportedReservations: (local: unknown[], imported: unknown[]) => [...local, ...imported] }));
vi.mock("@/lib/singa/session", () => ({ startStaffSingaSession: mocks.start }));
vi.mock("@/lib/room-cleaning", () => ({ listRoomCleaningAlerts: async () => [] }));
vi.mock("@/lib/pricing-config-store", () => ({ getVenuePricingSnapshot: async () => ({ config: PARTY_ROOM_PREVIEW_PRICING }) }));
import { createStaffWalkIn } from "@/lib/booking/staff-walkin";
import { demoDeleteReservation } from "@/lib/reservations/demo-store";
const ids: string[] = [];
const now = new Date("2026-12-05T23:30:00Z");
const event = reservation({ id: "tripleseat-synthetic-qa", resourceCode: "OR", resourceName: "The Ocean Room", guestName: "QA Holiday Event",
  startsAt: "2026-12-05T22:30:00Z", endsAt: "2026-12-06T01:30:00Z", durationMinutes: 180, gotabSyncStatus: "external_schedule" });
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(now); vi.clearAllMocks();
  for (const key of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_PROJECT_ID"]) vi.stubEnv(key, "");
  mocks.schedule.mockResolvedValue({ reservations: [event], health: "fresh" });
  mocks.start.mockResolvedValue({ session: { id: "qa-timer", expiresAt: event.endsAt }, remainingMinutes: 120 });
});
afterEach(() => { for (const id of ids.splice(0)) demoDeleteReservation(id); vi.useRealTimers(); vi.unstubAllEnvs(); });
const input = { resourceCode: "OR", guestName: "Room Deck", partySize: 1, durationMinutes: 120, markPaid: true,
  allowShortDuration: true, singaMode: "staff_timer" as const, eventHostReservationId: event.id };
it("requires warning confirmation for an ongoing EventHost reservation and never starts automatically", async () => {
  await expect(createStaffWalkIn(input)).rejects.toThrow("Review the reservation overlap");
  expect(mocks.start).not.toHaveBeenCalled();
});
it("starts only the remaining event time, preserves the booked calendar window and records zero new sales", async () => {
  const conflicts = roomStartBufferConflicts([event], "OR", now.toISOString(), event.endsAt);
  const result = await createStaffWalkIn({ ...input, bufferOverride: { employeeName: "QA Employee", reason: "Staff confirmed event room is ready", reviewedConflictsKey: roomStartReviewKey(conflicts) } });
  ids.push(result.reservation.id);
  expect(result.reservation).toMatchObject({ guestName: event.guestName, startsAt: new Date(event.startsAt).toISOString(), endsAt: new Date(event.endsAt).toISOString(),
    durationMinutes: 180, priceCents: 0, gotabSyncStatus: "staff_event_booking" });
  expect(mocks.start).toHaveBeenCalledWith(expect.objectContaining({ id: result.reservation.id }), true, 120,
    expect.objectContaining({ exactExpiresAt: event.endsAt, durationAlreadyIncludesBuffer: true, refuseActiveRoom: true }));
});
it("does not trust a missing, future or different-room event", async () => {
  for (const changed of [{ ...event, resourceCode: "P" }, { ...event, startsAt: "2026-12-06T00:00Z" }]) {
    mocks.schedule.mockResolvedValue({ reservations: [changed], health: "fresh" });
    await expect(createStaffWalkIn(input)).rejects.toThrow("not currently within");
  }
  expect(mocks.start).not.toHaveBeenCalled();
});
