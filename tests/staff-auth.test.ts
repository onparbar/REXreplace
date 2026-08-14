import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isValidManagerOverrideCode,
  isValidStaffCode,
  staffSessionToken,
} from "@/lib/staff-auth";

describe("production staff authentication", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("fails closed when production credentials are missing", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("STAFF_ACCESS_CODE", "");
    vi.stubEnv("MANAGER_OVERRIDE_CODE", "");
    vi.stubEnv("STAFF_AUTH_SECRET", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");

    expect(isValidStaffCode("4464")).toBe(false);
    expect(isValidManagerOverrideCode("9999")).toBe(false);
    await expect(staffSessionToken()).rejects.toThrow(
      "STAFF_AUTH_SECRET is required in production",
    );
  });
});
