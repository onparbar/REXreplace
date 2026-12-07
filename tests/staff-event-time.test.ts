import { expect, it } from "vitest";
import { staffEventDurationToEnd, staffEventEndTime } from "@/lib/reservations/staff-event-time";
import { validateStaffWalkInInput } from "@/lib/booking/staff-walkin";
import { filterRowsByVenueDay } from "@/lib/supabase/reservation-queries";
import type { ReservationRow } from "@/lib/reservations/map";

it("interprets 11 AM to midnight as 13 hours in venue time", () => {
  expect(staffEventDurationToEnd("2026-12-07T16:00:00Z", "00:00")).toBe(780);
  expect(staffEventEndTime("2026-12-07T16:00:00Z", 780)).toBe("00:00");
  expect(staffEventDurationToEnd("2026-12-07T16:00:00Z", "16:00")).toBe(300);
  expect(() => staffEventDurationToEnd("invalid", "00:00")).toThrow();
  expect(() => staffEventDurationToEnd("2026-12-07T16:00:00Z", "25:00")).toThrow();
});

it("handles daylight-saving midnight rollover using venue dates, not the browser timezone", () => {
  expect(staffEventDurationToEnd("2026-11-01T03:00:00Z", "03:00")).toBe(300);
  expect(staffEventDurationToEnd("2026-03-08T04:00:00Z", "04:00")).toBe(240);
});

it("allows custom whole-minute event blocks for every space but not paid blocks or automatic starts", () => {
  for (const resourceCode of ["P", "DI", "VIPL", "VIPS"]) {
    const base = { resourceCode, guestName: "Company event", partySize: 1, markPaid: true,
      staffBookingKind: "event" as const, singaMode: "none" as const,
      ...(resourceCode.startsWith("VIP") ? { vipBookingKind: "event" as const } : {}) };
    for (const durationMinutes of [5, 137, 300, 780, 1440]) expect(() => validateStaffWalkInInput({ ...base, durationMinutes })).not.toThrow();
    for (const durationMinutes of [0, -1, 4, 1441, 137.5, Infinity, NaN]) expect(() => validateStaffWalkInInput({ ...base, durationMinutes })).toThrow();
  }
  const paid = { resourceCode: "P", guestName: "Paid guest", partySize: 1, markPaid: true, durationMinutes: 780 };
  expect(() => validateStaffWalkInInput(paid)).toThrow();
  expect(() => validateStaffWalkInInput({ ...paid, staffBookingKind: "event", singaMode: "staff_timer" })).toThrow("cannot start");
});

it("keeps an overnight event hold visible on the following operating day", () => {
  const event = { starts_at: "2026-12-07T16:00:00Z", ends_at: "2026-12-08T16:00:00Z", gotab_sync_status: "staff_event_booking" } as ReservationRow;
  expect(filterRowsByVenueDay([event], "2026-12-08")).toEqual([event]);
  expect(filterRowsByVenueDay([event], "2026-12-09")).toEqual([]);
});
