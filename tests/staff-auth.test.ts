import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isValidManagerOverrideCode,
  staffSessionToken,
  readStaffSession,
  isValidStaffToken,
  STAFF_SESSION_MAX_AGE_SECONDS,
} from "@/lib/staff-auth";

describe("production staff authentication", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

  it("fails closed when production credentials are missing", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("STAFF_ACCESS_CODE", "");
    vi.stubEnv("MANAGER_OVERRIDE_CODE", "");
    vi.stubEnv("STAFF_AUTH_SECRET", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");

    expect(isValidManagerOverrideCode("9999")).toBe(false);
    await expect(staffSessionToken({ name: "Test Employee" })).rejects.toThrow(
      "STAFF_AUTH_SECRET is required in production",
    );
  });

  it("signs employee identity without including the PIN and rejects altered identities", async () => {
    vi.stubEnv("STAFF_AUTH_SECRET", "test-secret");
    vi.stubEnv("STAFF_EMPLOYEE_PIN_ROSTER_JSON", JSON.stringify([{ name: "Test Employee", pin: "1234" }, { name: "Other Employee", pin: "5678" }]));
    const token = await staffSessionToken({ name: "Test Employee" });
    expect(await readStaffSession(token)).toEqual({ name: "Test Employee" });
    expect(await isValidStaffToken(token)).toBe(true);
    const [payload, signature] = token.split(".");
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString());
    expect(decoded).not.toHaveProperty("pin");
    const changed = Buffer.from(JSON.stringify({ ...decoded, name: "Other Employee" })).toString("base64url");
    expect(await readStaffSession(`${changed}.${signature}`)).toBeNull();
    expect(await readStaffSession(signature)).toBeNull();
    expect(await readStaffSession(`${token}.extra`)).toBeNull();
  });

  it("expires signed sessions and rejects employees removed from the roster", async () => {
    vi.stubEnv("STAFF_AUTH_SECRET", "test-secret");
    vi.stubEnv("STAFF_EMPLOYEE_PIN_ROSTER_JSON", JSON.stringify([{ name: "Test Employee", pin: "1234" }]));
    vi.useFakeTimers();
    const token = await staffSessionToken({ name: "Test Employee" });
    vi.advanceTimersByTime(STAFF_SESSION_MAX_AGE_SECONDS * 1000);
    expect(await readStaffSession(token)).toBeNull();
    const current = await staffSessionToken({ name: "Test Employee" });
    vi.stubEnv("STAFF_EMPLOYEE_PIN_ROSTER_JSON", JSON.stringify([{ name: "Other Employee", pin: "5678" }]));
    expect(await readStaffSession(current)).toBeNull();
    vi.stubEnv("STAFF_EMPLOYEE_PIN_ROSTER_JSON", "");
    expect(await readStaffSession(current)).toBeNull();
  });
});
