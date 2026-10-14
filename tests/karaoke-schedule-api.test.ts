import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { reservation } from "./support/reservation";
import { completedKioskExtensionNote } from "@/lib/reservations/kiosk-extension-metadata";

const mocks = vi.hoisted(() => ({ local: vi.fn(), imported: vi.fn() }));
vi.mock("@/lib/supabase/env", () => ({ isSupabaseConfigured: () => true }));
vi.mock("@/lib/supabase/reservation-queries", () => ({ fetchReservationsForVenueDay: mocks.local }));
vi.mock("@/lib/entertainment-schedule/client", () => ({
  getImportedSchedule: mocks.imported,
  mergeImportedReservations: (local: unknown[], imported: unknown[]) => [...local, ...imported],
}));
import { GET } from "@/app/api/karaoke-schedule/route";

function request(date?: string, key = "test-read-key") {
  return new NextRequest(`https://example.com/api/karaoke-schedule${date ? `?date=${date}` : ""}`, { headers: { Authorization: `Bearer ${key}` } });
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("KARAOKE_SCHEDULE_API_TOKEN", "test-read-key");
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-15T02:00:00Z"));
  mocks.local.mockResolvedValue([]);
  mocks.imported.mockResolvedValue({ reservations: [], health: "fresh", fetchedAt: "2026-10-15T02:00:00Z" });
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("read-only karaoke schedule", () => {
  it("rejects unauthorized and unconfigured requests before querying data", async () => {
    expect((await GET(request(undefined, ""))).status).toBe(401);
    expect((await GET(request(undefined, "wrong-key"))).status).toBe(401);
    vi.stubEnv("KARAOKE_SCHEDULE_API_TOKEN", "");
    expect((await GET(request())).status).toBe(503);
    expect(mocks.local).not.toHaveBeenCalled();
  });
  it("defaults to today's venue date and includes all five rooms", async () => {
    const response = await GET(request());
    const body = await response.json();
    expect(body).toMatchObject({ date: "2026-10-14", timeZone: "America/New_York", complete: true, bookingCount: 0 });
    expect(body.rooms).toHaveLength(5);
    expect(mocks.local).toHaveBeenCalledWith("2026-10-14");
    expect(response.headers.get("cache-control")).toContain("no-store");
  });
  it("matches calendar filtering, retains overnight times, and omits private fields", async () => {
    const booked = reservation({ startsAt: "2026-10-15T04:00:00Z", endsAt: "2026-10-15T05:00:00Z" });
    mocks.local.mockResolvedValue([
      booked, reservation({ id: "unpaid", paymentStatus: "pending" }),
      { ...booked, id: "cancelled", status: "cancelled" },
      { ...booked, id: "no-show", status: "no_show" },
      { ...booked, id: "vip", bookingType: "vip", resourceCode: "VIPS" },
      { ...booked, id: "extension", notes: completedKioskExtensionNote("source") },
    ]);
    mocks.imported.mockResolvedValue({ reservations: [{ ...booked, id: "tripleseat-event", resourceCode: "P" }], health: "fresh", fetchedAt: null });
    const body = await (await GET(request("2026-10-14"))).json();
    expect(body.bookingCount).toBe(2);
    expect(body.rooms.find((room: { code: string }) => room.code === "DI").bookings[0].endsAt).toBe("2026-10-15T05:00:00Z");
    const serialized = JSON.stringify(body);
    for (const forbidden of ["guestPhone", "guestEmail", "reservationToken", "confirmationCode", "gotab", "notes"]) expect(serialized).not.toContain(forbidden);
  });
  it("labels missing or stale EventHost data as incomplete", async () => {
    mocks.imported.mockRejectedValueOnce(new Error("upstream down"));
    expect(await (await GET(request())).json()).toMatchObject({ complete: false, scheduleHealth: "unavailable" });
    mocks.imported.mockResolvedValueOnce({ reservations: [], health: "stale", fetchedAt: null });
    expect(await (await GET(request())).json()).toMatchObject({ complete: false, scheduleHealth: "stale" });
  });
  it("rejects impossible dates and sanitizes database failures", async () => {
    for (const date of ["2026-02-30", "2026-13-01", "bad"]) expect((await GET(request(date))).status).toBe(400);
    mocks.local.mockRejectedValueOnce(new Error("secret database detail"));
    const response = await GET(request());
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("secret database detail");
  });
});
