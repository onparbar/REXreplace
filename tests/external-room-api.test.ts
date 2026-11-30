import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ adjust: vi.fn(), unauthorized: false }));
vi.mock("@/lib/singa/external-room-adjustment", () => ({ adjustExternalRoomTimer: mocks.adjust }));
vi.mock("@/lib/staff-request", () => ({ requireStaffApi: () => mocks.unauthorized ? Response.json({ error: "Sign in" }, { status: 401 }) : null }));
import { PATCH } from "@/app/api/singa/rooms/route";

const body = { resourceCode: "OR", sessionId: "timer-1", expectedExpiresAt: "2026-11-15T01:00:00Z", adjustMinutes: 30 };
const request = (patch: Record<string, unknown> = {}) => new NextRequest("https://onparbookings.com/api/singa/rooms", {
  method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, ...patch }),
});
beforeEach(() => { vi.clearAllMocks(); mocks.unauthorized = false; vi.stubEnv("MANAGER_OVERRIDE_CODE", "test-manager-pin"); mocks.adjust.mockResolvedValue({ id: "timer-1" }); });
afterEach(() => vi.unstubAllEnvs());

it("requires staff authentication before touching a timer", async () => {
  mocks.unauthorized = true;
  expect((await PATCH(request())).status).toBe(401);
  expect(mocks.adjust).not.toHaveBeenCalled();
});
it("allows normal additions with conflicts enforced and only enables override for the correct PIN", async () => {
  expect((await PATCH(request())).status).toBe(200);
  expect(mocks.adjust).toHaveBeenLastCalledWith({ ...body, managerOverride: false });
  const response = await PATCH(request({ managerCode: "test-manager-pin" }));
  expect(response.status).toBe(200);
  expect((await response.json()).managerOverride).toBe(true);
  expect(mocks.adjust).toHaveBeenLastCalledWith({ ...body, managerOverride: true });
});
it("does not trust a client override boolean or wrong manager PIN", async () => {
  expect((await PATCH(request({ managerCode: "bad", managerOverride: true }))).status).toBe(403);
  expect(mocks.adjust).not.toHaveBeenCalled();
  await PATCH(request({ managerOverride: true }));
  expect(mocks.adjust).toHaveBeenLastCalledWith({ ...body, managerOverride: false });
});
it("requires the expected timer expiration and numeric minute input", async () => {
  for (const patch of [{ expectedExpiresAt: null }, { adjustMinutes: "30" }, { sessionId: null }]) {
    expect((await PATCH(request(patch))).status).toBe(400);
  }
  expect(mocks.adjust).not.toHaveBeenCalled();
});
