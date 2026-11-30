import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeStaffNotes } from "@/lib/reservations/staff-notes";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { insertReservationAtomically } from "@/lib/supabase/atomic-reservations";
import { validateStaffWalkInInput } from "@/lib/booking/staff-walkin";

describe("optional private staff booking notes", () => {
  it("accepts omitted/empty notes and keeps multiline text", () => {
    for (const value of [undefined, null, "", "  "]) expect(normalizeStaffNotes(value)).toBeNull();
    expect(normalizeStaffNotes("  Birthday\nBring cake  ")).toBe("Birthday\nBring cake");
    for (const value of [1, {}, [], false]) expect(() => normalizeStaffNotes(value)).toThrow("must be text");
    expect(normalizeStaffNotes("x".repeat(2000))).toHaveLength(2000);
    expect(() => normalizeStaffNotes("x".repeat(2001))).toThrow("2000");
  });

  it("does not require notes for any of the staff block types", () => {
    const base = { resourceCode: "DI", guestName: "Guest", partySize: 1, durationMinutes: 60, markPaid: true };
    for (const extra of [{}, { singaMode: "staff_timer" as const }, { staffBookingKind: "event" as const }]) {
      expect(() => validateStaffWalkInInput({ ...base, ...extra })).not.toThrow();
      expect(() => validateStaffWalkInInput({ ...base, ...extra, staffNotes: "Birthday" })).not.toThrow();
    }
    expect(() => validateStaffWalkInInput({ ...base, staffNotes: "x".repeat(2001) })).toThrow("2000");
  });

  it("does not expose internal notes through the shared customer reservation mapper", () => {
    const mapped = rowToReservation({ id: "booking", resource_code: "DI", notes: "Walk-in (staff)", staff_notes: "Internal only" } as unknown as ReservationRow);
    expect(mapped.notes).toBe("Walk-in (staff)");
    expect(mapped).not.toHaveProperty("staffNotes");
    expect(JSON.stringify(mapped)).not.toContain("Internal only");
  });

  it("saves notes atomically and never falls back to a partial booking", async () => {
    const release = { eq: vi.fn().mockReturnThis(), lt: vi.fn().mockResolvedValue({ error: null }) };
    const from = vi.fn(() => ({ update: () => release }));
    const rpc = vi.fn().mockResolvedValue({ error: { code: "PGRST202", message: "Could not find the function" } });
    const db = { from, rpc } as unknown as SupabaseClient;
    await expect(insertReservationAtomically(db, { staff_notes: "Birthday" })).rejects.toThrow("migration is required");
    expect(rpc).toHaveBeenCalledWith("create_reservation_with_staff_notes", expect.objectContaining({ p_reservation: { staff_notes: "Birthday" } }));
    expect(from).toHaveBeenCalledTimes(1);
    rpc.mockResolvedValueOnce({ data: { id: "booking" }, error: null });
    await insertReservationAtomically(db, { staff_notes: null });
    expect(rpc).toHaveBeenLastCalledWith("create_reservation_if_available", expect.anything());
  });
});
