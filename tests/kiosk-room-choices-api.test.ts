import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cloneVenuePricingConfig, DEFAULT_VENUE_PRICING } from "@/lib/pricing-config";
import { reservation } from "./support/reservation";
import { RESOURCES } from "@/lib/constants";

const mocks = vi.hoisted(() => ({ local: vi.fn(), schedule: vi.fn(), pricing: vi.fn() }));
vi.mock("@/lib/supabase/env", () => ({ isSupabaseConfigured: () => true }));
vi.mock("@/lib/supabase/reservation-queries", () => ({ fetchReservationsForVenueRange: mocks.local }));
vi.mock("@/lib/pricing-config-store", () => ({ getVenuePricingSnapshot: mocks.pricing }));
vi.mock("@/lib/entertainment-schedule/client", () => ({ getImportedSchedule: mocks.schedule, mergeImportedReservations: (a: unknown[], b: unknown[]) => [...a, ...b] }));
import { GET } from "@/app/api/buy/rooms/route";

beforeEach(() => {
  vi.resetAllMocks(); vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-25T20:00:00Z"));
  mocks.local.mockResolvedValue([]); mocks.schedule.mockResolvedValue({ reservations: [], health: "fresh" });
  mocks.pricing.mockResolvedValue({ config: cloneVenuePricingConfig(DEFAULT_VENUE_PRICING) });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

it("reads the shared schedule and prices once for all rooms and never exposes guest records", async () => {
  mocks.local.mockResolvedValue([reservation({ guestName: "Private Guest", guestPhone: "+19375550123", startsAt: "2026-11-25T20:00:00Z", endsAt: "2026-11-25T21:00:00Z" })]);
  const response = await GET(); const body = await response.json();
  expect(response.status).toBe(200); expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(mocks.local).toHaveBeenCalledExactlyOnceWith("2026-11-25", "2026-12-01");
  expect(mocks.schedule).toHaveBeenCalledExactlyOnceWith("2026-11-25", "2026-12-01", { requireFresh: true });
  expect(mocks.pricing).toHaveBeenCalledTimes(1); expect(body.rooms).toHaveLength(5);
  expect(JSON.stringify(body)).not.toContain("Private Guest"); expect(JSON.stringify(body)).not.toContain("+19375550123");
  expect(body.rooms.find((row: { resourceCode: string }) => row.resourceCode === "DI").nextAvailable.startsAt).toBe("2026-11-25T21:20:00.000Z");
});

it("honors all five karaoke blocks supplied by EventHost for a Big Show", async () => {
  mocks.schedule.mockResolvedValue({ health: "fresh", reservations: RESOURCES.filter(r => r.bookingType === "karaoke").map(r => reservation({ id: `tripleseat-${r.code}`, resourceCode: r.code, startsAt: "2026-11-25T20:00:00Z", endsAt: "2026-11-25T23:00:00Z" })) });
  const body = await (await GET()).json();
  expect(body.rooms.every((row: { nextAvailable: { startsAt: string } }) => row.nextAvailable.startsAt === "2026-11-25T23:20:00.000Z")).toBe(true);
});

it("fails closed for stale or unavailable upstream schedules and pricing failures", async () => {
  mocks.schedule.mockResolvedValue({ reservations: [], health: "stale" });
  expect((await GET()).status).toBe(503);
  mocks.schedule.mockRejectedValue(new Error("Upstream unavailable")); expect((await GET()).status).toBe(503);
  mocks.schedule.mockResolvedValue({ reservations: [], health: "fresh" }); mocks.pricing.mockRejectedValue(new Error("Pricing unavailable"));
  expect((await GET()).status).toBe(503);
});

it("retains the prior operating day after midnight and refuses unconfigured production schedules", async () => {
  vi.setSystemTime(new Date("2026-11-28T05:05:00Z")); await GET();
  expect(mocks.local).toHaveBeenCalledWith("2026-11-27", "2026-12-03");
  vi.stubEnv("NODE_ENV", "production"); mocks.schedule.mockResolvedValue({ reservations: [], health: "unconfigured" });
  expect((await GET()).status).toBe(503);
});
