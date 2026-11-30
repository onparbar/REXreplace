import { afterEach, beforeEach, it, expect, vi } from "vitest";
const state = vi.hoisted(() => ({ configured: true, production: true, devices: [] as Record<string, unknown>[], alerts: [] as Record<string, unknown>[], rpc: vi.fn(), send: vi.fn(), list: vi.fn(), filters: [] as unknown[] }));
vi.mock("@/lib/staff-push/apns", () => ({ isApnsConfigured: (environment?: string) => state.configured && (environment !== "production" || state.production), sendCleaningPush: state.send }));
vi.mock("@/lib/staff-push/devices", () => ({ pushStorageConfigured: () => true, pushHash: async (value: string) => value }));
vi.mock("@/lib/staff-employees", () => ({ findStaffEmployee: (name: string) => name === "Current Staff" ? { name } : null }));
vi.mock("@/lib/room-cleaning", () => ({ listRoomCleaningAlerts: state.list, latestCleaningAlertsByRoom: (alerts: Record<string, unknown>[]) => {
  const map = new Map<string, Record<string, unknown>>();
  for (const alert of alerts) { const previous = map.get(String(alert.resourceCode)); if (!previous || String(previous.endedAt) < String(alert.endedAt)) map.set(String(alert.resourceCode), alert); }
  return map;
} }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: state.rpc, from: () => {
  let selecting = false;
  const q = {
    select: () => { selecting = true; return q; }, delete: () => q,
    lte: () => q, gt: () => q, order: () => q, range: () => q,
    eq: (key: string, value: unknown) => { state.filters.push([key, value]); return q; },
    then: (resolve: (value: unknown) => void) => resolve({ data: selecting ? state.devices : null, error: null }),
  }; return q;
} }) }));
import { sendPendingCleaningPushes } from "@/lib/staff-push/cleaning";
import { staffPushSessionProof } from "@/lib/staff-auth";

const device = { id: "device-1", token: "ab".repeat(32), environment: "production", employee_name: "Current Staff", session_hash: "session-1", session_proof: "", expires_at: "2026-11-02T14:00:00.000Z", updated_at: "2026-10-30T14:00:00Z" };
const alert = { id: "alert-1", sourceReservationId: "private-booking", resourceCode: "P", resourceName: "Pink room", endedAt: "2026-10-30T14:00:00Z", deadlineAt: "2026-10-30T14:20:00Z", guestReadyAt: null, guestReservationId: "private-guest" };
beforeEach(async () => {
  vi.stubEnv("STAFF_AUTH_SECRET", "synthetic-signing-secret");
  device.session_proof = await staffPushSessionProof(device.session_hash, device.employee_name, device.expires_at);
  state.configured = state.production = true; state.devices = [device]; state.alerts = [alert]; state.filters.length = 0;
  vi.clearAllMocks(); state.list.mockImplementation(async () => state.alerts);
  state.rpc.mockImplementation(async (method: string) => ({ data: method.startsWith("claim_") ? "claim-1" : null, error: null }));
  state.send.mockResolvedValue({ ok: true });
});
afterEach(() => vi.unstubAllEnvs());
it("creates due alerts without a page poll, sends only the latest room version and acknowledges accepted pushes", async () => {
  state.alerts = [{ ...alert, id: "older", endedAt: "2026-10-30T13:00:00Z" }, alert];
  const result = await sendPendingCleaningPushes();
  expect(state.list).toHaveBeenCalledTimes(1); expect(state.send).toHaveBeenCalledTimes(1);
  expect(state.rpc).toHaveBeenCalledWith("claim_staff_push_delivery", expect.objectContaining({ p_device_id: device.id, p_alert_id: alert.id, p_session_hash: device.session_hash, p_ended_at: alert.endedAt, p_guest_ready_at: null }));
  expect(state.rpc).toHaveBeenCalledWith("finish_staff_push_delivery", expect.objectContaining({ p_claim_id: "claim-1", p_sent: true }));
  expect(result).toMatchObject({ sent: 1, failed: 0 });
});
it("does not resend an already claimed/sent/stale event, and separates extension and guest-ready versions", async () => {
  state.rpc.mockResolvedValue({ data: null, error: null });
  expect((await sendPendingCleaningPushes()).skipped).toBe(1); expect(state.send).not.toHaveBeenCalled();
  const first = state.rpc.mock.calls[0][1].p_event_key;
  state.alerts = [{ ...alert, endedAt: "2026-10-30T14:30:00Z" }]; await sendPendingCleaningPushes();
  expect(state.rpc.mock.calls[1][1].p_event_key).not.toBe(first);
  state.alerts = [{ ...alert, guestReadyAt: "2026-10-30T14:10:00Z" }]; await sendPendingCleaningPushes();
  expect(state.rpc.mock.calls[2][1].p_event_key).not.toBe(first);
});
it("retries transport failure and disables invalid tokens only if registration identity/version still matches", async () => {
  state.send.mockRejectedValueOnce(new Error("private transport detail"));
  expect((await sendPendingCleaningPushes()).failed).toBe(1);
  expect(state.rpc).toHaveBeenCalledWith("finish_staff_push_delivery", expect.objectContaining({ p_sent: false }));
  state.send.mockResolvedValue({ ok: false, permanent: true });
  expect((await sendPendingCleaningPushes()).disabled).toBe(1);
  expect(state.filters).toContainEqual(["session_hash", device.session_hash]);
  expect(state.filters).toContainEqual(["updated_at", device.updated_at]);
});
it("revokes removed employees and sends nothing when configuration is absent", async () => {
  state.devices = [{ ...device, employee_name: "Removed Staff" }];
  expect((await sendPendingCleaningPushes()).disabled).toBe(1); expect(state.send).not.toHaveBeenCalled();
  state.configured = false; vi.clearAllMocks();
  expect((await sendPendingCleaningPushes()).configured).toBe(false); expect(state.list).not.toHaveBeenCalled();
});
it("revokes registrations when the staff signing secret rotates", async () => {
  vi.stubEnv("STAFF_AUTH_SECRET", "rotated-signing-secret");
  expect((await sendPendingCleaningPushes()).disabled).toBe(1);
  expect(state.send).not.toHaveBeenCalled();
});
it("skips devices in an unconfigured Apple environment without claiming a delivery", async () => {
  state.production = false;
  const result = await sendPendingCleaningPushes();
  expect(result).toMatchObject({ configured: true, sent: 0, skipped: 1 });
  expect(state.rpc).not.toHaveBeenCalled(); expect(state.send).not.toHaveBeenCalled();
});
