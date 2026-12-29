import { beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_VENUE_PRICING } from "@/lib/pricing-config";
import { reservation } from "./support/reservation";

const mocks = vi.hoisted(() => ({ insert: vi.fn(), reviewed: vi.fn(), schedule: vi.fn(), start: vi.fn(), local: vi.fn() }));
vi.mock("@/lib/supabase/env", () => ({ isSupabaseConfigured: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ gte: () => ({ lte: mocks.local }) }) }) }) }) }));
vi.mock("@/lib/supabase/atomic-reservations", () => ({ insertReservationAtomically: mocks.insert, insertReviewedStaffBlock: mocks.reviewed }));
vi.mock("@/lib/entertainment-schedule/client", () => ({ getImportedSchedule: mocks.schedule, mergeImportedReservations: (a: unknown[], b: unknown[]) => [...a, ...b] }));
vi.mock("@/lib/pricing-config-store", () => ({ getVenuePricingSnapshot: async () => ({ config: DEFAULT_VENUE_PRICING }) }));
vi.mock("@/lib/singa/session", () => ({ startStaffSingaSession: mocks.start }));
import { createStaffWalkIn, createStaffWalkInBatch } from "@/lib/booking/staff-walkin";

const input = { resourceCode: "P", guestName: "Company event", partySize: 1, markPaid: true,
  staffBookingKind: "event" as const, singaMode: "none" as const, startsAt: "2026-12-09T16:00:00Z", durationMinutes: 780, enteredByEmployeeName: "Verified Employee" };
beforeEach(() => {
  vi.clearAllMocks(); mocks.schedule.mockResolvedValue({ reservations: [] });
  mocks.local.mockResolvedValue({ data: [], error: null });
  mocks.reviewed.mockImplementation(async (_db, row) => ({ ...row, id: "override-event", created_at: input.startsAt, updated_at: input.startsAt }));
  mocks.insert.mockImplementation(async (_db, row) => ({ ...row, id: "saved-event", created_at: input.startsAt, updated_at: input.startsAt }));
});
it("saves an 11 AM-midnight event atomically for zero new sales without starting Singa", async () => {
  const result = await createStaffWalkIn(input);
  expect(result.reservation).toMatchObject({ startsAt: input.startsAt, endsAt: "2026-12-10T05:00:00.000Z", durationMinutes: 780, priceCents: 0, gotabSyncStatus: "staff_event_booking", enteredByEmployeeName: "Verified Employee" });
  expect(mocks.insert).toHaveBeenCalledOnce(); expect(mocks.start).not.toHaveBeenCalled();
});
it("checks EventHost conflicts before saving the custom window", async () => {
  mocks.schedule.mockResolvedValue({ reservations: [reservation({ resourceCode: "P", startsAt: "2026-12-09T20:00Z", endsAt: "2026-12-09T21:00Z" })] });
  await expect(createStaffWalkIn(input)).rejects.toThrow("already booked");
  expect(mocks.insert).not.toHaveBeenCalled();
});
it("supports custom duration across karaoke and both VIPs in the existing batch flow", async () => {
  const result = await createStaffWalkInBatch({ ...input, resourceCodes: ["P", "VIPL", "VIPS"], vipBookingKind: "event", durationMinutes: 300 });
  expect(result).toHaveLength(3); expect(mocks.insert).toHaveBeenCalledTimes(3);
  for (const [,row] of mocks.insert.mock.calls) expect(row).toMatchObject({ duration_minutes: 300, price_cents: 0, gotab_sync_status: "staff_event_booking" });
  expect(mocks.start).not.toHaveBeenCalled();
});
it("requires a fresh review of every affected room before writing any staff block", async () => {
  const event = reservation({ id: "tripleseat-demo", resourceCode: "VIPL", startsAt: "2026-12-09T20:00Z", endsAt: "2026-12-09T21:00Z" });
  const batch = { ...input, resourceCodes: ["P", "VIPL"], vipBookingKind: "event" as const };
  mocks.schedule.mockResolvedValue({ reservations: [event] });
  const error = await createStaffWalkInBatch(batch).catch(e => e);
  expect(error.conflicts[0]).toMatchObject({ source: "EventHost", kind: "overlap", overlapMinutes: 60 });
  expect(mocks.insert).not.toHaveBeenCalled();
  const approved = { ...batch, reviewedBlockKey: error.reviewKey };
  await expect(createStaffWalkInBatch({ ...approved, durationMinutes: 600 })).rejects.toThrow("already booked");
  mocks.schedule.mockResolvedValue({ reservations: [{ ...event, endsAt: "2026-12-09T22:00Z" }] });
  await expect(createStaffWalkInBatch(approved)).rejects.toThrow("already booked");
  expect(mocks.reviewed).not.toHaveBeenCalled();
  mocks.schedule.mockResolvedValue({ reservations: [event] });
  await expect(createStaffWalkInBatch(approved)).resolves.toHaveLength(2);
  expect(mocks.reviewed).toHaveBeenCalledOnce();
  expect(mocks.insert).toHaveBeenCalledOnce();
  expect(mocks.start).not.toHaveBeenCalled();
});

it("lets staff review a short buffer on a paid block, but never an open guest checkout", async () => {
  const paid = { ...input, staffBookingKind: "paid_block" as const, durationMinutes: 60 };
  const near = reservation({ resourceCode: "P", startsAt: "2026-12-09T17:10Z", endsAt: "2026-12-09T18:10Z" });
  mocks.schedule.mockResolvedValue({ reservations: [near] });
  const error = await createStaffWalkIn(paid).catch(e => e);
  expect(error.conflicts[0]).toMatchObject({ kind: "buffer", cleaningGapMinutes: 10 });
  await createStaffWalkIn({ ...paid, reviewedBlockKey: error.reviewKey });
  mocks.local.mockResolvedValue({ data: [{
    id: "guest-hold", resource_code: "P", status: "pending_payment", payment_status: "unpaid",
    starts_at: input.startsAt, ends_at: "2026-12-09T17:00Z", created_at: new Date().toISOString(),
  }], error: null });
  await expect(createStaffWalkIn({ ...paid, reviewedBlockKey: error.reviewKey })).rejects.toThrow("guest checkout");
  expect(mocks.reviewed).toHaveBeenCalledOnce();
  expect(mocks.start).not.toHaveBeenCalled();
});
