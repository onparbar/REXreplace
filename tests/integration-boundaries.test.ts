import { afterEach, describe, expect, it, vi } from "vitest";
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
  vi.unstubAllGlobals();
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

  it("coalesces a cold burst into one EventHost request", async () => {
    vi.resetModules();
    process.env.ENTERTAINMENT_SCHEDULE_API_URL =
      "https://eventhost.example/api/schedule";
    process.env.ENTERTAINMENT_SCHEDULE_API_TOKEN = "test-token";
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ reservations: [] }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const { getImportedSchedule } = await import(
      "@/lib/entertainment-schedule/client"
    );

    const results = await Promise.all(
      Array.from({ length: 25 }, () =>
        getImportedSchedule("2026-12-01", "2026-12-01"),
      ),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(results).toHaveLength(25);
    expect(results.every((result) => result.health === "fresh")).toBe(true);
  });

  it("requires the signed staff cookie for protected APIs", async () => {
    process.env.STAFF_AUTH_SECRET = "test-secret";
    process.env.STAFF_EMPLOYEE_PIN_ROSTER_JSON = JSON.stringify([{ name: "Test Employee", pin: "1234" }]);
    const denied = await requireStaffApi(
      new NextRequest("https://example.com/api/reservations"),
    );
    expect(denied?.status).toBe(401);

    const request = new NextRequest("https://example.com/api/reservations", {
      headers: {
        cookie: `${STAFF_AUTH_COOKIE}=${await staffSessionToken({ name: "Test Employee" })}`,
      },
    });
    expect(await requireStaffApi(request)).toBeNull();
  });
});
