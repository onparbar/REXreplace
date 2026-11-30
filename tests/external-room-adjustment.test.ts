import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { reservation } from "./support/reservation";

const mocks = vi.hoisted(() => ({ resolve: vi.fn(), update: vi.fn(), local: vi.fn(), imported: vi.fn() }));
vi.mock("@/lib/singa/session", () => ({ resolveSingaDeviceForRoom: mocks.resolve }));
vi.mock("@/lib/singa/client", () => ({ updateSingaTimerSession: mocks.update }));
vi.mock("@/lib/supabase/env", () => ({ isSupabaseConfigured: () => true }));
vi.mock("@/lib/supabase/reservation-queries", () => ({ fetchReservationsForVenueDay: mocks.local }));
vi.mock("@/lib/entertainment-schedule/client", () => ({ getImportedSchedule: mocks.imported }));
import { adjustExternalRoomTimer } from "@/lib/singa/external-room-adjustment";

const input = { resourceCode: "OR", sessionId: "external-1", expectedExpiresAt: "2026-11-15T01:00:00Z", adjustMinutes: 30, managerOverride: false };
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-15T00:00:00Z")); vi.clearAllMocks();
  mocks.resolve.mockResolvedValue({ id: "ocean", session: { id: "external-1", is_active: true, expires_at: "2026-11-15T01:00:00.000Z" } });
  mocks.update.mockImplementation(async (id, expires_at) => ({ id, expires_at }));
  mocks.local.mockResolvedValue([]); mocks.imported.mockResolvedValue({ reservations: [] });
});
afterEach(() => vi.useRealTimers());

it("adds exact minutes to the existing portal timer without creating a session or paid reservation", async () => {
  await expect(adjustExternalRoomTimer(input)).resolves.toMatchObject({ id: "external-1", expires_at: "2026-11-15T01:30:00.000Z" });
  expect(mocks.update).toHaveBeenCalledWith("external-1", "2026-11-15T01:30:00.000Z");
  expect(mocks.imported).toHaveBeenCalledWith("2026-11-14", "2026-11-14", { requireFresh: true });
});
it.each(["local", "imported"] as const)("protects the cleaning buffer against %s bookings", async source => {
  const next = reservation({ resourceCode: "OR", startsAt: "2026-11-15T01:45:00Z", endsAt: "2026-11-15T02:45:00Z" });
  if (source === "local") mocks.local.mockResolvedValue([next]); else mocks.imported.mockResolvedValue({ reservations: [next] });
  await expect(adjustExternalRoomTimer(input)).rejects.toThrow("20-minute reset");
  expect(mocks.update).not.toHaveBeenCalled();
});
it("allows the explicit manager override without depending on schedule availability", async () => {
  mocks.imported.mockRejectedValue(new Error("Unavailable"));
  await adjustExternalRoomTimer({ ...input, managerOverride: true });
  expect(mocks.update).toHaveBeenCalledTimes(1);
  expect(mocks.local).not.toHaveBeenCalled(); expect(mocks.imported).not.toHaveBeenCalled();
});
it("fails closed on schedule failures for normal additions", async () => {
  mocks.imported.mockRejectedValue(new Error("Schedule unavailable"));
  await expect(adjustExternalRoomTimer(input)).rejects.toThrow("Schedule unavailable");
  expect(mocks.update).not.toHaveBeenCalled();
});
it("rejects a changed session or expiration, including replays of a successful adjustment", async () => {
  for (const patch of [{ sessionId: "other" }, { expectedExpiresAt: "2026-11-15T01:01:00Z" }]) {
    await expect(adjustExternalRoomTimer({ ...input, ...patch })).rejects.toThrow("timer changed");
  }
  expect(mocks.update).not.toHaveBeenCalled();
});
it("subtracts time without consulting future bookings but never below five minutes", async () => {
  await adjustExternalRoomTimer({ ...input, adjustMinutes: -30 });
  expect(mocks.update).toHaveBeenCalledWith("external-1", "2026-11-15T00:30:00.000Z");
  await expect(adjustExternalRoomTimer({ ...input, adjustMinutes: -56 })).rejects.toThrow("below 5 minutes");
  expect(mocks.local).not.toHaveBeenCalled();
});
it("does not override closing time even with a manager PIN", async () => {
  await expect(adjustExternalRoomTimer({ ...input, adjustMinutes: 300, managerOverride: true })).rejects.toThrow("must end by");
  expect(mocks.update).not.toHaveBeenCalled();
});
it.each([0, 1.5, NaN, 361])("rejects invalid minute input %s", async adjustMinutes => {
  await expect(adjustExternalRoomTimer({ ...input, adjustMinutes })).rejects.toThrow("Choose between");
  expect(mocks.update).not.toHaveBeenCalled();
});
it("does not restart an expired or stopped room", async () => {
  mocks.resolve.mockResolvedValue({ id: "ocean", session: { id: "external-1", is_active: false, expires_at: input.expectedExpiresAt } });
  await expect(adjustExternalRoomTimer(input)).rejects.toThrow("No live Singa timer");
  expect(mocks.update).not.toHaveBeenCalled();
});
