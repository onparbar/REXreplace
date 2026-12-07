import { expect, it } from "vitest";
import { staffAllDayEvent, staffEventDurationToEnd, staffEventEndTime } from "@/lib/reservations/staff-event-time";
import { validateStaffWalkInInput } from "@/lib/booking/staff-walkin";
import { filterRowsByVenueDay } from "@/lib/supabase/reservation-queries";
import type { ReservationRow } from "@/lib/reservations/map";

it("sets all-day events to venue hours for every weekday, independently of customer booking cutoffs", () => {
  for (const day of ["2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]) {
    const event = staffAllDayEvent(day);
    expect(event).toEqual({ startsAt: `${day}T16:00:00.000Z`, endsAt: new Date(`${day}T23:00:00-05:00`).toISOString(), durationMinutes: 720 });
  }
  for (const day of ["2026-12-11", "2026-12-12", "2027-01-01"]) {
    const event = staffAllDayEvent(day);
    expect(event.startsAt).toBe(`${day}T16:00:00.000Z`);
    expect(staffEventEndTime(event.startsAt, event.durationMinutes)).toBe("01:00");
    expect(event.durationMinutes).toBe(840);
    expect(Date.parse(event.endsAt)).toBe(Date.parse(event.startsAt) + 14 * 60 * 60_000);
  }
  expect(staffAllDayEvent("2026-07-10").startsAt).toBe("2026-07-10T15:00:00.000Z");
  expect(staffAllDayEvent("2026-03-08").durationMinutes).toBe(720);
  for (const day of ["invalid", "2026-02-30", "2026-13-01"]) expect(() => staffAllDayEvent(day)).toThrow();
});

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
