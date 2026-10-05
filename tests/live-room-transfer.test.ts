import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { reservation } from "./support/reservation";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), resolve: vi.fn(), create: vi.fn(), update: vi.fn(), stop: vi.fn(), states: [] as string[] }));
vi.mock("@/lib/supabase/env", () => ({ isSupabaseConfigured: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: mocks.rpc, from: mocks.from }) }));
vi.mock("@/lib/singa/session", () => ({ resolveSingaDeviceForRoom: mocks.resolve }));
vi.mock("@/lib/singa/client", () => ({ createSingaDeviceSession: mocks.create, updateSingaTimerSession: mocks.update, deleteSingaTimerSession: mocks.stop }));
vi.mock("@/lib/reservations/map", () => ({ rowToReservation: (row: unknown) => row }));
import { transferLiveSingaReservation } from "@/lib/singa/live-transfer";

const booking = reservation({ resourceCode: "P", status: "checked_in" });
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-08-15T22:15:30Z")); vi.clearAllMocks(); mocks.states.length = 0;
  mocks.rpc.mockImplementation(async (name: string) => ({ data: name === "claim_live_room_transfer" ? {
    id: "transfer-1", source_room: "P", target_room: "GR", source_session_code: "STAFF:source", ends_at: booking.endsAt,
  } : { ...booking, resourceCode: "GR" }, error: null }));
  mocks.from.mockImplementation(() => {
    const q = { update: (patch: { state?: string }) => { if (patch.state) mocks.states.push(patch.state); return q; }, eq: () => q,
      then: (resolve: (value: unknown) => void) => resolve({ error: null }) };
    return q;
  });
  mocks.resolve.mockImplementation(async (code: string) => ({ id: `${code}-device`, session: code === "P" ? { id: "source", expires_at: booking.endsAt } : null }));
  mocks.create.mockResolvedValue({ id: "target", expires_at: "2026-08-15T23:00:30Z" });
  mocks.update.mockResolvedValue({ id: "target", expires_at: booking.endsAt });
  mocks.stop.mockResolvedValue(undefined);
});
afterEach(() => vi.useRealTimers());
describe("Singa live-room transfer", () => {
  it("starts only the target with remaining time, fixes exact end, stops the known source, then commits", async () => {
    expect(await transferLiveSingaReservation(booking, "GR")).toMatchObject({ resourceCode: "GR", endsAt: booking.endsAt });
    expect(mocks.create).toHaveBeenCalledWith("GR-device", 45);
    expect(mocks.update).toHaveBeenCalledWith("target", booking.endsAt);
    expect(mocks.stop).toHaveBeenCalledWith("source");
    expect(mocks.create.mock.invocationCallOrder[0]).toBeLessThan(mocks.stop.mock.invocationCallOrder[0]);
    expect(mocks.rpc).toHaveBeenLastCalledWith("finish_live_room_transfer", { p_transfer_id: "transfer-1" });
  });
  it("rejects occupied destinations before touching either timer", async () => {
    mocks.resolve.mockImplementation(async (code: string) => ({ id: code, session: { id: code === "P" ? "source" : "other", expires_at: booking.endsAt } }));
    await expect(transferLiveSingaReservation(booking, "GR")).rejects.toThrow("already running");
    expect(mocks.create).not.toHaveBeenCalled(); expect(mocks.stop).not.toHaveBeenCalled(); expect(mocks.states).toEqual(["failed"]);
  });
  it("never stops an unexpected source session", async () => {
    mocks.resolve.mockResolvedValue({ id: "source-device", session: { id: "replacement", expires_at: booking.endsAt } });
    await expect(transferLiveSingaReservation(booking, "GR")).rejects.toThrow("timer changed");
    expect(mocks.stop).not.toHaveBeenCalled();
  });
  it("removes the destination and retains the source if setting its end time fails", async () => {
    mocks.update.mockRejectedValue(new Error("Singa failed"));
    await expect(transferLiveSingaReservation(booking, "GR")).rejects.toThrow("Singa failed");
    expect(mocks.stop).toHaveBeenCalledExactlyOnceWith("target"); expect(mocks.states).toEqual(["failed"]);
  });
  it("keeps a durable recovery lock on an ambiguous create timeout", async () => {
    mocks.create.mockRejectedValue(new Error("Timeout"));
    await expect(transferLiveSingaReservation(booking, "GR")).rejects.toThrow("staff verification");
    expect(mocks.stop).not.toHaveBeenCalled(); expect(mocks.states).toEqual(["recovery_required"]);
  });
  it("does not delete the running destination if database finalization fails", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: { id: "transfer-1", source_room: "P", target_room: "GR", source_session_code: "STAFF:source", ends_at: booking.endsAt } })
      .mockResolvedValue({ data: null, error: { message: "database unavailable" } });
    await expect(transferLiveSingaReservation(booking, "GR")).rejects.toThrow("staff verification");
    expect(mocks.stop).toHaveBeenCalledExactlyOnceWith("source"); expect(mocks.states).toEqual(["recovery_required"]);
  });
});
