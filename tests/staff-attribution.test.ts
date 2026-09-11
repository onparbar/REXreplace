import { describe, expect, it } from "vitest";
import {
  staffBookingNote,
  staffEmployeeNameFromNote,
} from "@/lib/reservations/staff-attribution";

describe("staff booking attribution", () => {
  it("preserves the booking note prefix and recovers the employee name", () => {
    const note = staffBookingNote("Walk-in (staff)", "  Test   Employee ");

    expect(note.startsWith("Walk-in (staff)")).toBe(true);
    expect(staffEmployeeNameFromNote(note)).toBe("Test Employee");
  });

  it("leaves non-attributed notes unchanged", () => {
    expect(staffBookingNote("Event booking (staff)")).toBe(
      "Event booking (staff)",
    );
    expect(staffEmployeeNameFromNote("Tripleseat reservation")).toBeNull();
  });
});
