import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { GET, PATCH } from "@/app/api/reservations/[id]/route";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/staff-request", () => ({ requireStaffApi: mocks.auth }));
vi.mock("@/lib/supabase/env", () => ({ isSupabaseConfigured: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: mocks.from }) }));
const ctx = { params: Promise.resolve({ id: "booking-1" }) };
function request(body: unknown) {
  return new NextRequest("https://example.com/api/reservations/booking-1", {
    method: "PATCH", body: JSON.stringify(body), headers: { "Content-Type": "application/json" },
  });
}
function query(data: unknown, error: unknown = null) {
  const q = { update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data, error }), single: vi.fn().mockResolvedValue({ data, error }) };
  mocks.from.mockReturnValueOnce(q);
  return q;
}
beforeEach(() => { vi.clearAllMocks(); mocks.auth.mockResolvedValue(null); });

describe("staff-only notes API", () => {
  it("requires staff sign-in for reads and writes", async () => {
    mocks.auth.mockResolvedValue(NextResponse.json({ error: "Staff sign-in required" }, { status: 401 }));
    expect((await PATCH(request({ staffNotes: "Private", expectedStaffNotes: null }), ctx)).status).toBe(401);
    expect((await GET(request({}), ctx)).status).toBe(401);
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it("writes only staff_notes, preserving pricing, metadata and reservation times", async () => {
    const q = query({ id: "booking-1", staff_notes: "Birthday\nCake" });
    const response = await PATCH(request({ staffNotes: "  Birthday\nCake  ", expectedStaffNotes: null }), ctx);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ staffNotes: "Birthday\nCake" });
    expect(q.update).toHaveBeenCalledWith({ staff_notes: "Birthday\nCake" });
    expect(q.is).toHaveBeenCalledWith("staff_notes", null);
  });
  it("can clear notes and compare against the saved text", async () => {
    const q = query({ id: "booking-1", staff_notes: null });
    expect((await PATCH(request({ staffNotes: "  ", expectedStaffNotes: "Old note" }), ctx)).status).toBe(200);
    expect(q.update).toHaveBeenCalledWith({ staff_notes: null });
    expect(q.eq).toHaveBeenCalledWith("staff_notes", "Old note");
  });
  it("rejects invalid input and mixed scheduling/payment changes", async () => {
    for (const body of [{ staffNotes: 123, expectedStaffNotes: null }, { staffNotes: "x".repeat(2001), expectedStaffNotes: null },
      { staffNotes: "Note" }, { staffNotes: "Note", expectedStaffNotes: null, status: "confirmed" },
      { staffNotes: "Note", expectedStaffNotes: null, startsAt: "2030-01-01" }]) {
      expect((await PATCH(request(body), ctx)).status).toBe(400);
    }
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it("does not overwrite a concurrent staff edit", async () => {
    query(null); query({ id: "booking-1" });
    const response = await PATCH(request({ staffNotes: "Mine", expectedStaffNotes: null }), ctx);
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("Another staff member");
  });
  it("reports a deleted booking or failed write", async () => {
    query(null); query(null);
    expect((await PATCH(request({ staffNotes: "Mine", expectedStaffNotes: null }), ctx)).status).toBe(404);
    query(null, { message: "private database error" });
    const response = await PATCH(request({ staffNotes: "Mine", expectedStaffNotes: null }), ctx);
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("private database error");
  });
  it("loads private notes separately from shared reservation data", async () => {
    query({ id: "booking-1", resource_code: "DI", staff_notes: "Internal" });
    const response = await GET(request({}), ctx);
    const body = await response.json();
    expect(body.staffNotes).toBe("Internal");
    expect(body.reservation).not.toHaveProperty("staffNotes");
  });
});
