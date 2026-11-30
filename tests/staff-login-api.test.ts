import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST as login } from "@/app/api/staff/login/route";
import { POST as logout } from "@/app/api/staff/logout/route";
import { readStaffSession, STAFF_AUTH_COOKIE } from "@/lib/staff-auth";
import { requireStaffApi } from "@/lib/staff-request";

vi.mock("@/lib/rate-limit", () => ({ consumeRateLimit: () => ({ allowed: true }) }));

beforeEach(() => {
  vi.stubEnv("STAFF_AUTH_SECRET", "api-test-secret");
  vi.stubEnv("STAFF_EMPLOYEE_PIN_ROSTER_JSON", JSON.stringify([{ name: "First Employee", pin: "1234" }, { name: "Second Employee", pin: "5678" }]));
});
afterEach(() => vi.unstubAllEnvs());

function request(code: unknown) {
  return new NextRequest("https://example.com/api/staff/login", { method: "POST", body: JSON.stringify({ code }), headers: { "Content-Type": "application/json" } });
}

describe("individual employee login and sign-out", () => {
  it("logs in each employee with distinct signed identities and a private cookie", async () => {
    vi.stubEnv("NODE_ENV", "production");
    for (const [pin, name] of [["1234", "First Employee"], ["5678", "Second Employee"]]) {
      const response = await login(request(pin));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true, employee: { name } });
      const cookie = response.cookies.get(STAFF_AUTH_COOKIE);
      expect(await readStaffSession(cookie?.value)).toEqual({ name });
      expect(response.headers.get("set-cookie")).toMatch(/HttpOnly/i);
      expect(response.headers.get("set-cookie")).toMatch(/Secure/i);
      expect(response.headers.get("set-cookie")).toMatch(/SameSite=strict/i);
      expect(await requireStaffApi(new NextRequest("https://example.com/api/reservations", { headers: { cookie: `${STAFF_AUTH_COOKIE}=${cookie?.value}` } }))).toBeNull();
    }
  });

  it("rejects the old shared code and malformed inputs without a cookie", async () => {
    vi.stubEnv("STAFF_ACCESS_CODE", "4464");
    for (const code of ["4464", "9999", 1234, {}, "12a4", "123", null]) {
      const response = await login(request(code));
      expect(response.status).toBe(401);
      expect(response.cookies.get(STAFF_AUTH_COOKIE)).toBeUndefined();
    }
  });

  it("fails closed for unavailable roster configuration", async () => {
    vi.stubEnv("STAFF_EMPLOYEE_PIN_ROSTER_JSON", "");
    expect((await login(request("1234"))).status).toBe(503);
  });

  it("returns a sanitized configuration error without a cookie when the production signing secret is missing", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("STAFF_AUTH_SECRET", "");
    const response = await login(request("1234"));
    expect(response.status).toBe(503);
    expect(response.cookies.get(STAFF_AUTH_COOKIE)).toBeUndefined();
    expect(await response.json()).toEqual({ error: "Employee sign-in is temporarily unavailable" });
  });

  it("clears only the staff cookie with matching security settings and denies signed-out API requests", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const response = await logout(new NextRequest("https://example.com/api/staff/logout", { method: "POST" }));
    expect(response.cookies.get(STAFF_AUTH_COOKIE)).toMatchObject({ value: "", maxAge: 0, path: "/", httpOnly: true, secure: true, sameSite: "strict" });
    expect(await requireStaffApi(new NextRequest("https://example.com/api/reservations"))).toMatchObject({ status: 401 });
  });
});
