import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { entertainmentScheduleChunks } from "@/lib/entertainment-schedule/client";
import { requireStaffApi } from "@/lib/staff-request";
import {
  staffSessionToken,
  STAFF_AUTH_COOKIE,
} from "@/lib/staff-auth";

const savedEnv = { ...process.env };
afterEach(() => {
  process.env = { ...savedEnv };
});

describe("external integration boundaries", () => {
  it("chunks long EventHost ranges into supported 31-day requests", () => {
    expect(entertainmentScheduleChunks("2026-08-01", "2026-08-31")).toEqual([
      { from: "2026-08-01", to: "2026-08-31" },
    ]);
    expect(entertainmentScheduleChunks("2026-08-01", "2026-09-01")).toEqual([
      { from: "2026-08-01", to: "2026-08-31" },
      { from: "2026-09-01", to: "2026-09-01" },
    ]);
    expect(() => entertainmentScheduleChunks("2026-02-30", "2026-03-01")).toThrow(
      "Invalid entertainment schedule date range",
    );
    expect(() => entertainmentScheduleChunks("2026-08-02", "2026-08-01")).toThrow(
      "Invalid entertainment schedule date range",
    );
  });

  it("requires the signed staff cookie for protected APIs", async () => {
    process.env.STAFF_AUTH_SECRET = "test-secret";
    const denied = await requireStaffApi(
      new NextRequest("https://example.com/api/reservations"),
    );
    expect(denied?.status).toBe(401);

    const request = new NextRequest("https://example.com/api/reservations", {
      headers: {
        cookie: `${STAFF_AUTH_COOKIE}=${await staffSessionToken()}`,
      },
    });
    expect(await requireStaffApi(request)).toBeNull();
  });
});
