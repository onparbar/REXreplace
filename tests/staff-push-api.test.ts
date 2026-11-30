import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const state = vi.hoisted(() => ({ configured: true, production: true, storage: true, revoked: false, error: null as null | { code?: string; message: string }, writes: [] as unknown[], filters: [] as unknown[] }));
vi.mock("@/lib/staff-push/apns", () => ({ isApnsConfigured: (environment?: string) => state.configured && (environment !== "production" || state.production) }));
vi.mock("@/lib/supabase/env", () => ({ isSupabaseConfigured: () => state.storage, getSupabaseServiceRoleKey: () => state.storage ? "synthetic-service-role" : "" }));
vi.mock("@/lib/rate-limit", () => ({ consumeRateLimit: () => ({ allowed: true }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({
  rpc: async (method: string, args: unknown) => { state.writes.push({ method, args }); return { data: method.startsWith("register_") && !state.revoked ? "device-1" : null, error: state.error }; },
  from: () => {
  const q = {
    upsert: (value: unknown) => { state.writes.push(value); return Promise.resolve({ error: state.error }); },
    delete: () => q,
    eq: (key: string, value: unknown) => { state.filters.push([key, value]); return q; },
    then: (resolve: (value: unknown) => void) => resolve({ error: state.error }),
  }; return q;
} }) }));
import { POST, DELETE } from "@/app/api/staff/push-devices/route";
import { POST as logout } from "@/app/api/staff/logout/route";
import { staffSessionToken, STAFF_AUTH_COOKIE, STAFF_SESSION_MAX_AGE_SECONDS } from "@/lib/staff-auth";
import { pushHash } from "@/lib/staff-push/devices";

const token = "ab".repeat(32);
let cookie: string;
beforeEach(async () => {
  vi.stubEnv("STAFF_AUTH_SECRET", "synthetic-test-auth");
  vi.stubEnv("STAFF_EMPLOYEE_PIN_ROSTER_JSON", JSON.stringify([{ name: "Test Staff", pin: "1234" }]));
  state.configured = state.production = state.storage = true; state.revoked = false; state.error = null; state.writes.length = state.filters.length = 0;
  cookie = await staffSessionToken({ name: "Test Staff" });
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });
function request(body: unknown = { token, environment: "production" }, options: { authenticated?: boolean; origin?: string; method?: string } = {}) {
  return new NextRequest("https://onparbookings.com/api/staff/push-devices", {
    method: options.method ?? "POST", body: JSON.stringify(body), headers: {
      "Content-Type": "application/json",
      ...(options.authenticated === false ? {} : { cookie: `${STAFF_AUTH_COOKIE}=${cookie}` }),
      ...(options.origin ? { Origin: options.origin } : {}),
    },
  });
}
describe("native staff push registration", () => {
  it("requires a valid same-origin staff session, including expiry and roster checks", async () => {
    expect((await POST(request(undefined, { authenticated: false }))).status).toBe(401);
    expect((await POST(request(undefined, { origin: "https://untrusted.example" }))).status).toBe(403);
    vi.useFakeTimers(); vi.advanceTimersByTime(STAFF_SESSION_MAX_AGE_SECONDS * 1000);
    expect((await POST(request())).status).toBe(401);
    vi.useRealTimers();
    vi.stubEnv("STAFF_EMPLOYEE_PIN_ROSTER_JSON", JSON.stringify([{ name: "Other Staff", pin: "5678" }]));
    expect((await POST(request())).status).toBe(401);
    expect(state.writes).toEqual([]);
  });
  it("rejects arbitrary environments and malformed tokens before storage", async () => {
    for (const body of [{ token, environment: "https://attacker.example" }, { token, environment: { toString: null } }, { token: "xyz", environment: "production" }, { token: "a".repeat(65), environment: "sandbox" }, { token: "ab".repeat(257), environment: "sandbox" }, null]) {
      expect((await POST(request(body))).status).toBe(400);
    }
    expect(state.writes).toEqual([]);
  });
  it("binds the normalized token to server-derived employee, session hash and signed expiry", async () => {
    const response = await POST(request({ token: token.toUpperCase(), environment: "sandbox", employeeName: "Forged Staff", expiresAt: "2099-01-01" }));
    const body = await response.json();
    expect(response.status).toBe(200); expect(body).toEqual({ ok: true, expiresAt: expect.any(String) });
    expect(state.writes[0]).toMatchObject({ method: "register_staff_push_device", args: { p_token: token, p_environment: "sandbox", p_employee_name: "Test Staff", p_session_hash: await pushHash(cookie), p_expires_at: body.expiresAt, p_session_proof: expect.stringMatching(/^[a-f0-9]{64}$/) } });
    expect(JSON.stringify(state.writes)).not.toContain(cookie);
    expect(new Date(body.expiresAt).getTime()).toBeLessThanOrEqual(Date.now() + STAFF_SESSION_MAX_AGE_SECONDS * 1000);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
  it("never reports enabled for missing APNs/storage or unavailable migration", async () => {
    state.configured = false; expect((await POST(request())).status).toBe(503);
    state.configured = true; state.storage = false; expect((await POST(request())).status).toBe(503);
    state.storage = true; state.error = { code: "42P01", message: "private database details" };
    const response = await POST(request()); expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("private database");
  });
  it("removes only the current device/session even if Apple keys are unavailable", async () => {
    state.configured = false;
    const response = await DELETE(request(undefined, { method: "DELETE" }));
    expect(response.status).toBe(200);
    expect(state.filters).toEqual([["token", token], ["environment", "production"], ["session_hash", await pushHash(cookie)]]);
  });
  it("does not enable a production device when only the sandbox Apple key is configured", async () => {
    state.production = false;
    expect((await POST(request())).status).toBe(503);
    expect((await POST(request({ token, environment: "sandbox" }))).status).toBe(200);
  });
  it("rejects a revoked push session even if its original signed cookie has not expired", async () => {
    state.revoked = true;
    const response = await POST(request()); expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Staff sign-in required" });
  });
  it("revokes all registrations for this session before confirming sign-out; failure keeps the cookie", async () => {
    state.error = { message: "storage failed" };
    const failed = await logout(request()); expect(failed.status).toBe(503);
    expect(failed.headers.get("set-cookie")).toBeNull();
    state.error = null; state.writes.length = 0;
    const response = await logout(request()); expect(response.status).toBe(200);
    expect(state.writes).toEqual([{ method: "revoke_staff_push_session", args: { p_session_hash: await pushHash(cookie), p_expires_at: expect.any(String) } }]);
    expect(response.cookies.get(STAFF_AUTH_COOKIE)?.maxAge).toBe(0);
  });
  it("clears malformed, expired or removed-employee logout cookies without creating revocation rows", async () => {
    const valid = cookie;
    cookie = "arbitrary-attacker-controlled-value";
    expect((await logout(request())).status).toBe(200);
    cookie = valid;
    vi.useFakeTimers(); vi.advanceTimersByTime(STAFF_SESSION_MAX_AGE_SECONDS * 1000);
    expect((await logout(request())).status).toBe(200);
    vi.useRealTimers();
    vi.stubEnv("STAFF_EMPLOYEE_PIN_ROSTER_JSON", JSON.stringify([{ name: "Other Staff", pin: "5678" }]));
    expect((await logout(request())).status).toBe(200);
    expect(state.writes).toEqual([]);
  });
});
