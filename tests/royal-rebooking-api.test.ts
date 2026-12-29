import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/reschedule/route";
import { PARTY_ROOM_PREVIEW_PRICING } from "@/lib/pricing-config";
import { getImportedSchedule } from "@/lib/entertainment-schedule/client";
import { sendSms } from "@/lib/sms/twilio";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/sms/twilio", () => ({ sendSms: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/reservation-queries", () => ({ fetchReservationsForVenueDay: async () => [] }));
vi.mock("@/lib/entertainment-schedule/client", () => ({
  getImportedSchedule: vi.fn(),
  mergeImportedReservations: (local: unknown[], events: unknown[]) => [...local, ...events],
}));
vi.mock("@/lib/pricing-config-store", () => ({
  getVenuePricingSnapshot: async () => ({ config: PARTY_ROOM_PREVIEW_PRICING, revision: "current" }),
}));

const saved = { resource_code: "RR", guest_phone: "+12025550111", guest_name: "Not public",
  starts_at: "2030-08-16T22:00:00.000Z", ends_at: "2030-08-16T23:00:00.000Z" };
const db = {
  from: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
  gt: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), maybeSingle: vi.fn(), rpc: vi.fn(),
};
beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.mocked(createAdminClient).mockReturnValue(db as unknown as ReturnType<typeof createAdminClient>);
  db.maybeSingle.mockResolvedValue({ data: { redeemed_id: null } });
  db.rpc.mockResolvedValue({ data: saved });
  vi.mocked(getImportedSchedule).mockResolvedValue({ health: "fresh", reservations: [], fetchedAt: null });
  vi.mocked(sendSms).mockResolvedValue(true);
});
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

function submit(overrides = {}) {
  return POST(new NextRequest("https://example.test/api/reschedule", {
    method: "POST",
    body: JSON.stringify({ action: "confirm", token: "a".repeat(43), day: "2030-08-16",
      room: "RR", startsAt: saved.starts_at, ...overrides }),
  }));
}

it("disables previews in production and never accepts a missing invite", async () => {
  expect((await submit({ token: "preview" })).status).toBe(410);
  expect(createAdminClient).not.toHaveBeenCalled();
  db.maybeSingle.mockResolvedValueOnce({ data: null });
  expect((await submit()).status).toBe(410);
  expect(getImportedSchedule).not.toHaveBeenCalled();
});

it("rejects higher-priced rooms, VIPs, out-of-day starts and stale schedules before writing", async () => {
  for (const input of [{ room: "GR" }, { room: "VIPL" }, { day: "2030-08-15" }]) {
    expect((await submit(input)).status).toBe(409);
  }
  vi.mocked(getImportedSchedule).mockResolvedValueOnce({ health: "stale", reservations: [], fetchedAt: null });
  expect((await submit()).status).toBe(503);
  expect(db.rpc).not.toHaveBeenCalled();
  expect(sendSms).not.toHaveBeenCalled();
});

it("uses only the original phone and fixed duration, and reopens the receipt without sending again", async () => {
  const response = await submit({ guestPhone: "+12025550123", durationMinutes: 180, priceCents: 100 });
  expect(response.status).toBe(200);
  expect(db.rpc).toHaveBeenCalledWith("redeem_royal_rebooking", {
    p_hash: expect.stringMatching(/^[a-f0-9]{64}$/), p_room: "RR", p_start: saved.starts_at,
    p_code: expect.stringMatching(/^RR-/), p_pricing_revision: "current",
  });
  expect(sendSms).toHaveBeenCalledWith(saved.guest_phone, expect.stringContaining("No payment due."), { singleAttempt: true });
  const result = await response.json();
  expect(result).toEqual({ receipt: { room: "Royal Room", startsAt: saved.starts_at, endsAt: saved.ends_at } });
  db.maybeSingle.mockResolvedValueOnce({ data: { redeemed_id: "done" } }).mockResolvedValueOnce({ data: saved });
  expect(await (await submit({ action: "options" })).json()).toEqual(result);
  expect(db.rpc).toHaveBeenCalledTimes(1);
  expect(sendSms).toHaveBeenCalledTimes(1);
});
