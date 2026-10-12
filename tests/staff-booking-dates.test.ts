import { describe, expect, it } from "vitest";
import { staffBookingDateTime } from "@/lib/reservations/staff-booking-dates";

describe("staff booking date labels", () => {
  it("shows the creation date, year and local time rather than the reservation date", () => {
    expect(staffBookingDateTime("2025-12-31T23:30:00Z")).toBe("Wed, Dec 31, 2025 at 6:30 PM");
  });
  it("uses the local calendar date near midnight", () => {
    expect(staffBookingDateTime("2026-10-13T02:00:00Z")).toBe("Mon, Oct 12, 2026 at 10:00 PM");
  });
  it("handles both sides of the daylight-saving transition", () => {
    expect(staffBookingDateTime("2026-11-01T05:30:00Z")).toBe("Sun, Nov 1, 2026 at 1:30 AM");
    expect(staffBookingDateTime("2026-11-01T06:30:00Z")).toBe("Sun, Nov 1, 2026 at 1:30 AM");
  });
  it("does not crash when a date is unavailable", () => {
    expect(staffBookingDateTime("")).toBe("Not recorded");
    expect(staffBookingDateTime("invalid")).toBe("Not recorded");
  });
});
