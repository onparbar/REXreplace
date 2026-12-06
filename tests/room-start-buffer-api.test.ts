import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { RoomStartBufferConflictError } from "@/lib/booking/room-start-buffer";

const mocks = vi.hoisted(() => ({ create: vi.fn(), unauthorized: false, employee: "QA Employee", allowed: true }));
vi.mock("@/lib/booking/staff-walkin", () => ({ createStaffWalkIn: mocks.create }));
vi.mock("@/lib/staff-request", () => ({ requireStaffApi: () => mocks.unauthorized ? Response.json({ error: "Sign in" }, { status: 401 }) : null }));
vi.mock("@/lib/staff-auth", () => ({ STAFF_AUTH_COOKIE: "test-staff", readStaffSession: async () => mocks.employee ? { name: mocks.employee } : null,
  isValidManagerOverrideCode: (pin: string) => pin === "9999" }));
vi.mock("@/lib/rate-limit", () => ({ consumeRateLimit: () => ({ allowed: mocks.allowed }) }));
import { POST } from "@/app/api/singa/rooms/route";

const request = (extra: Record<string, unknown> = {}) => new NextRequest("http://localhost/api/singa/rooms", { method: "POST",
  headers: { "Content-Type": "application/json" }, body: JSON.stringify({resourceCode: "P", durationMinutes: 60, ...extra}) });
const approval = { managerCode: "9999", overrideReason: "Room cleaned and empty", roomReadyConfirmed: true };
beforeEach(() => { vi.clearAllMocks(); mocks.unauthorized = false; mocks.allowed = true; mocks.employee = "QA Employee"; mocks.create.mockResolvedValue({ reservation: { id: "qa" } }); });
it("never allows an unauthenticated start, even with a manager PIN", async () => {
  mocks.unauthorized = true;
  expect((await POST(request(approval))).status).toBe(401);
  expect(mocks.create).not.toHaveBeenCalled();
});
it("returns a reviewable warning rather than starting when only the buffer conflicts", async () => {
  mocks.create.mockRejectedValue(new RoomStartBufferConflictError([{ id: "previous", label: "Prime", startsAt: "2026-12-05T22:00Z", endsAt: "2026-12-05T23:00Z" }]));
  const response = await POST(request());
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ code: "room_start_buffer_conflict", conflicts: [{ id: "previous" }] });
});
it("requires correct PIN, room-ready acknowledgement, reason, signed identity and rate limit", async () => {
  for (const patch of [{ managerCode: "0000" }, { roomReadyConfirmed: false }, { overrideReason: "" }]) {
    expect((await POST(request({ ...approval, ...patch }))).status).toBeGreaterThanOrEqual(400);
  }
  mocks.employee = "";
  expect((await POST(request(approval))).status).toBe(401);
  mocks.employee = "QA Employee"; mocks.allowed = false;
  expect((await POST(request(approval))).status).toBe(429);
  expect(mocks.create).not.toHaveBeenCalled();
});
it("uses the signed employee, not the client's name, and does not forward the PIN", async () => {
  expect((await POST(request({ ...approval, employeeName: "Spoofed" }))).status).toBe(200);
  expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ bufferOverride: { employeeName: "QA Employee", reason: approval.overrideReason }, enteredByEmployeeName: "QA Employee" }));
  expect(JSON.stringify(mocks.create.mock.calls)).not.toContain("9999");
});
it("does not trust a standalone client override boolean", async () => {
  await POST(request({ managerOverride: true, bufferOverride: true }));
  expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ bufferOverride: undefined }));
});
it("accepts a signed employee's explicit reviewed warning without a manager PIN", async () => {
  const response = await POST(request({ confirmConflictStart: true, roomReadyConfirmed: true, reviewedConflictsKey: "[]", eventHostReservationId: "tripleseat-test" }));
  expect(response.status).toBe(200);
  expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ bufferOverride: expect.objectContaining({ employeeName: "QA Employee", reviewedConflictsKey: "[]" }), eventHostReservationId: "tripleseat-test", refuseActiveRoom: true }));
});
it("requires identity, room-ready confirmation and a review fingerprint for staff confirmation", async () => {
  expect((await POST(request({ confirmConflictStart: true }))).status).toBe(400);
  mocks.employee = "";
  expect((await POST(request({ confirmConflictStart: true, roomReadyConfirmed: true, reviewedConflictsKey: "[]" }))).status).toBe(401);
  expect(mocks.create).not.toHaveBeenCalled();
});
