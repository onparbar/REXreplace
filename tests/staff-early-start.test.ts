import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { reservation } from "./support/reservation";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), clean: vi.fn(), local: vi.fn(), imported: vi.fn(), resolve: vi.fn(), create: vi.fn(), states: [] as string[] }));
vi.mock("@/lib/supabase/env", () => ({ isSupabaseConfigured: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: mocks.rpc, from: mocks.from }) }));
vi.mock("@/lib/room-cleaning", () => ({ listRoomCleaningAlerts: mocks.clean }));
vi.mock("@/lib/supabase/reservation-queries", () => ({ fetchReservationsForVenueDay: mocks.local }));
vi.mock("@/lib/entertainment-schedule/client", () => ({ getImportedSchedule: mocks.imported }));
vi.mock("@/lib/singa/session", () => ({ resolveSingaDeviceForRoom: mocks.resolve }));
vi.mock("@/lib/singa/client", () => ({ createSingaDeviceSession: mocks.create }));
vi.mock("@/lib/reservations/map", () => ({ rowToReservation: (row: unknown) => row }));
import { startStaffReservationEarly } from "@/lib/booking/staff-early-start";
import { staffEarlyStartPlan } from "@/lib/booking/staff-early-start-plan";
import { RoomStartBufferConflictError, roomStartBufferConflicts, roomStartReviewKey } from "@/lib/booking/room-start-buffer";

const booking = reservation({ resourceCode: "P", startsAt: "2026-11-16T22:00:00Z", endsAt: "2026-11-16T23:00:00Z" });
const run = () => startStaffReservationEarly(booking, booking.updatedAt, "Signed Employee");
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-16T20:00:00Z")); vi.clearAllMocks(); mocks.states.length = 0;
  mocks.clean.mockResolvedValue([]); mocks.local.mockResolvedValue([booking]); mocks.imported.mockResolvedValue({ reservations: [] });
  mocks.resolve.mockResolvedValue({ id: "prime-device", session: null });
  mocks.create.mockResolvedValue({ id: "remote-1", expires_at: "2026-11-16T21:00:02Z" });
  mocks.rpc.mockImplementation(async (name: string) => ({ data: name === "claim_staff_early_start_reviewed" ? { id: "claim-1" } : {
    ...booking, startsAt: "2026-11-16T20:00:02Z", endsAt: "2026-11-16T21:00:02Z", status: "checked_in",
  }, error: null }));
  mocks.from.mockImplementation(() => {
    const q = { update: (patch: { state?: string }) => { if (patch.state) mocks.states.push(patch.state); return q; }, eq: () => q,
      then: (resolve: (value: unknown) => void) => resolve({ error: null }) };
    return q;
  });
});
afterEach(() => vi.useRealTimers());

it("starts only the reserved device for exactly the paid duration with no early, setup, or cleaning buffer added", async () => {
  expect(await run()).toMatchObject({ startsAt: "2026-11-16T20:00:02Z", endsAt: "2026-11-16T21:00:02Z", durationMinutes: 60, priceCents: 7900 });
  expect(mocks.create).toHaveBeenCalledExactlyOnceWith("prime-device", 60);
  expect(mocks.resolve).toHaveBeenCalledWith("P", { earlyStartId: "claim-1" });
  expect(mocks.rpc).toHaveBeenCalledWith("claim_staff_early_start_reviewed", { p_reservation_id: booking.id, p_expected_updated_at: booking.updatedAt, p_employee_name: "Signed Employee", p_reviewed_conflicts: [] });
});
it("rejects another room's booking, a pending hold, and EventHost conflicts before touching Singa", async () => {
  const conflict = reservation({ id: "other", resourceCode: "P", startsAt: "2026-11-16T19:00Z", endsAt: "2026-11-16T19:45Z" });
  for (const external of [false, true]) {
    mocks.local.mockResolvedValue(external ? [booking] : [booking, conflict]);
    mocks.imported.mockResolvedValue({ reservations: external ? [conflict] : [] });
    await expect(run()).rejects.toThrow(RoomStartBufferConflictError);
  }
  expect(mocks.create).not.toHaveBeenCalled(); expect(mocks.rpc).not.toHaveBeenCalled();
});
it("allows the reviewed buffer on the existing booking without creating a new booking or adding setup time", async () => {
  const previous = reservation({ id: "previous", resourceCode: "P", startsAt: "2026-11-16T19:00Z", endsAt: "2026-11-16T19:50Z" });
  mocks.local.mockResolvedValue([booking, previous]);
  const conflicts = roomStartBufferConflicts([previous], "P", new Date().toISOString(), booking.endsAt);
  const approval = { reviewedConflictsKey: roomStartReviewKey(conflicts), roomReadyConfirmed: true as const };
  await startStaffReservationEarly(booking, booking.updatedAt, "Signed Employee", approval);
  expect(mocks.create).toHaveBeenCalledExactlyOnceWith("prime-device", 60);
  expect(mocks.rpc).toHaveBeenCalledWith("claim_staff_early_start_reviewed", expect.objectContaining({ p_reservation_id: booking.id, p_reviewed_conflicts: conflicts }));
});
it("asks for a fresh review when an acknowledged booking changes", async () => {
  const previous = reservation({ id: "previous", resourceCode: "P", startsAt: "2026-11-16T19:00Z", endsAt: "2026-11-16T19:50Z" });
  const key = roomStartReviewKey(roomStartBufferConflicts([previous], "P", new Date().toISOString(), booking.endsAt));
  mocks.local.mockResolvedValue([booking, { ...previous, endsAt: "2026-11-16T19:55Z" }]);
  await expect(startStaffReservationEarly(booking, booking.updatedAt, "Signed Employee", { reviewedConflictsKey: key, roomReadyConfirmed: true })).rejects.toThrow(RoomStartBufferConflictError);
  expect(mocks.rpc).not.toHaveBeenCalled(); expect(mocks.create).not.toHaveBeenCalled();
});
it("rejects cleaning and stale edits, and fails closed if EventHost cannot be checked", async () => {
  await expect(startStaffReservationEarly(booking, "stale", "Signed Employee")).rejects.toThrow("booking changed");
  mocks.clean.mockResolvedValue([{ resourceCode: "P" }]);
  await expect(run()).rejects.toThrow("Mark this room cleaned");
  mocks.clean.mockResolvedValue([]); mocks.imported.mockRejectedValue(new Error("Schedule unavailable"));
  await expect(run()).rejects.toThrow("Schedule unavailable");
  expect(mocks.create).not.toHaveBeenCalled();
});
it("does not overwrite a room already started directly in Singa", async () => {
  mocks.resolve.mockResolvedValue({ id: "prime-device", session: { is_active: true, expires_at: booking.endsAt } });
  await expect(run()).rejects.toThrow("already running");
  expect(mocks.states).toEqual(["failed"]); expect(mocks.create).not.toHaveBeenCalled();
});
it("retains the claim after an ambiguous timeout rather than starting again", async () => {
  mocks.create.mockRejectedValue(new Error("504 Gateway Timeout"));
  await expect(run()).rejects.toThrow("Do not retry");
  expect(mocks.create).toHaveBeenCalledTimes(1); expect(mocks.states).toEqual(["recovery_required"]);
});
it("retries database finalization without creating a second Singa session", async () => {
  mocks.rpc.mockResolvedValueOnce({ data: { id: "claim-1" }, error: null })
    .mockResolvedValueOnce({ data: null, error: { message: "Lost database response" } })
    .mockResolvedValueOnce({ data: { ...booking, status: "checked_in" }, error: null });
  await run();
  expect(mocks.create).toHaveBeenCalledTimes(1); expect(mocks.rpc).toHaveBeenCalledTimes(3);
});
it("keeps the claim if the provider started but calendar finalization failed", async () => {
  mocks.rpc.mockResolvedValueOnce({ data: { id: "claim-1" }, error: null }).mockResolvedValue({ data: null, error: { message: "Database unavailable" } });
  await expect(run()).rejects.toThrow("staff verification");
  expect(mocks.states).toEqual(["recovery_required"]);
});
it("does not start a second timer if another request already holds the claim", async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: { message: "room_start_in_progress" } });
  await expect(run()).rejects.toThrow("already running");
  expect(mocks.create).not.toHaveBeenCalled(); expect(mocks.resolve).not.toHaveBeenCalled();
});
it("limits early overrides to paid, unstarted karaoke today during opening hours", () => {
  for (const patch of [{ paymentStatus: "pending" as const }, { status: "checked_in" as const }, { bookingType: "vip" as const },
    { startsAt: "2026-11-17T22:00Z", endsAt: "2026-11-17T23:00Z" }, { startsAt: "2026-11-16T19:00Z" }]) {
    expect(() => staffEarlyStartPlan({ ...booking, ...patch })).toThrow();
  }
  expect(() => staffEarlyStartPlan(booking, new Date("2026-11-16T15:00Z"))).toThrow("venue hours");
});
