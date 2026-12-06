import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { reservation } from "./support/reservation";
import { RoomStartBufferConflictError } from "@/lib/booking/room-start-buffer";

const mocks = vi.hoisted(() => ({ booking: null as ReturnType<typeof reservation> | null, early: vi.fn(), start: vi.fn() }));
vi.mock("@/lib/supabase/env", () => ({ isSupabaseConfigured: () => false }));
vi.mock("@/lib/reservations/demo-store", () => ({
  demoGetReservation: () => mocks.booking, demoListAllReservations: () => [mocks.booking], demoListSinga: () => [],
  demoListReservations: () => [], demoUpdateReservation: vi.fn(),
}));
vi.mock("@/lib/booking/staff-early-start", () => ({ startStaffReservationEarly: mocks.early }));
vi.mock("@/lib/singa/session", () => ({ checkInWithSinga: mocks.start, isStaffControlledSingaSession: () => false,
  adjustStaffSingaSession: vi.fn(), adjustSingaSession: vi.fn(), endSingaSession: vi.fn() }));
vi.mock("@/lib/room-cleaning", () => ({ activeCleaningAlertForReservation: vi.fn(), listRoomCleaningAlerts: vi.fn().mockResolvedValue([]), latestCleaningAlertsByRoom: () => new Map(), cleaningAlertAppliesToReservation: () => false }));
vi.mock("@/lib/booking/fulfill-paid", () => ({ notifyRoomStarted: vi.fn() }));
vi.mock("@/lib/gotab/sync", () => ({ syncGoTabPendingPayments: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ consumeRateLimit: () => ({ allowed: true }) }));
import { POST as staffPost } from "@/app/api/reservations/[id]/singa/route";
import { POST as guestPost } from "@/app/api/checkin/route";
import { STAFF_AUTH_COOKIE, staffSessionToken } from "@/lib/staff-auth";

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-16T20:00:00Z")); vi.clearAllMocks();
  vi.stubEnv("STAFF_AUTH_SECRET", "test-secret");
  vi.stubEnv("STAFF_EMPLOYEE_PIN_ROSTER_JSON", JSON.stringify([{ name: "Signed Employee", pin: "1234" }]));
  mocks.booking = reservation({ startsAt: "2026-11-16T22:00:00Z", endsAt: "2026-11-16T23:00:00Z" });
  mocks.early.mockResolvedValue({ ...mocks.booking, status: "checked_in", startsAt: "2026-11-16T20:00:00Z", endsAt: "2026-11-16T21:00:00Z" });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

const context = { params: Promise.resolve({ id: "reservation-1" }) };
async function staffRequest(body: unknown, signed = true) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (signed) headers.cookie = `${STAFF_AUTH_COOKIE}=${await staffSessionToken({ name: "Signed Employee" })}`;
  return new NextRequest("https://onparbookings.com/api/reservations/reservation-1/singa", { method: "POST", headers, body: JSON.stringify(body) });
}
it("accepts the explicit staff override and attributes it to the authenticated employee, never the request body", async () => {
  const response = await staffPost(await staffRequest({ startEarly: true, expectedUpdatedAt: mocks.booking!.updatedAt, employeeName: "Forged Employee" }), context);
  expect(response.status).toBe(200);
  expect((await response.json()).earlyStart).toBe(true);
  expect(mocks.early).toHaveBeenCalledWith(mocks.booking, mocks.booking!.updatedAt, "Signed Employee", undefined);
});
it("rejects unsigned early starts and ambiguous or unversioned requests", async () => {
  expect((await staffPost(await staffRequest({ startEarly: true }, false), context)).status).toBe(401);
  for (const body of [{ startEarly: true }, { startEarly: true, startReservedRoom: true, expectedUpdatedAt: mocks.booking!.updatedAt }]) {
    expect((await staffPost(await staffRequest(body), context)).status).toBe(400);
  }
  expect(mocks.early).not.toHaveBeenCalled();
});
it("leaves ordinary starts gated by the existing five-minute window", async () => {
  const response = await staffPost(await staffRequest({ startReservedRoom: true }), context);
  expect(response.status).toBe(400);
  expect((await response.json()).error).toContain("5 minutes before");
  expect(mocks.start).not.toHaveBeenCalled(); expect(mocks.early).not.toHaveBeenCalled();
});
it("cannot be invoked by adding override fields to guest self-check-in", async () => {
  const response = await guestPost(new NextRequest("https://onparbookings.com/api/checkin", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "checkin", contact: "+19375550123", reservationId: mocks.booking!.id, startEarly: true, managerCode: "9999", expectedUpdatedAt: mocks.booking!.updatedAt,
      confirmConflictStart: true, reviewedConflictsKey: "[]", roomReadyConfirmed: true }),
  }));
  expect(response.status).toBe(400);
  expect((await response.json()).error).toContain("Too early");
  expect(mocks.early).not.toHaveBeenCalled(); expect(mocks.start).not.toHaveBeenCalled();
});
it("returns the same reviewable warning as the Room Deck and forwards approval only for a signed employee", async () => {
  mocks.early.mockRejectedValueOnce(new RoomStartBufferConflictError([{ id: "previous", label: "Previous Prime", startsAt: "2026-11-16T19:00Z", endsAt: "2026-11-16T19:50Z", kind: "buffer" }], "2026-11-16T20:00Z", "2026-11-16T21:00Z"));
  const warning = await staffPost(await staffRequest({ startEarly: true, expectedUpdatedAt: mocks.booking!.updatedAt }), context);
  expect(warning.status).toBe(409);
  expect(await warning.json()).toMatchObject({ code: "room_start_buffer_conflict", conflicts: [{ id: "previous" }], expectedUpdatedAt: mocks.booking!.updatedAt });
  const response = await staffPost(await staffRequest({ startEarly: true, expectedUpdatedAt: mocks.booking!.updatedAt,
    confirmConflictStart: true, reviewedConflictsKey: "reviewed-key", roomReadyConfirmed: true }), context);
  expect(response.status).toBe(200);
  expect(mocks.early).toHaveBeenLastCalledWith(mocks.booking, mocks.booking!.updatedAt, "Signed Employee", { reviewedConflictsKey: "reviewed-key", roomReadyConfirmed: true });
});
it("does not treat an unacknowledged client override as approval", async () => {
  for (const patch of [{}, { reviewedConflictsKey: "[]" }, { roomReadyConfirmed: true }]) {
    expect((await staffPost(await staffRequest({ startEarly: true, expectedUpdatedAt: mocks.booking!.updatedAt, confirmConflictStart: true, ...patch }), context)).status).toBe(400);
  }
  expect(mocks.early).not.toHaveBeenCalled();
});
