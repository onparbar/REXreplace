import { afterEach, describe, expect, it, vi } from "vitest";
import { RESOURCES } from "@/lib/constants";
import {
  bookingSlotsForResource,
  intervalFitsVenueHours,
} from "@/lib/reservations/availability";
import {
  assertKaraokeEndTime,
  bookingClosingTime,
} from "@/lib/reservations/venue-hours";
import { venueDateTimeToUtc } from "@/lib/venue-time";
import { kioskExtensionInterval } from "@/lib/booking/kiosk-extension";
import { bookWithCheckout } from "@/lib/booking/checkout";
import { createStaffWalkIn } from "@/lib/booking/staff-walkin";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("karaoke operating hours", () => {
  it.each([
    ["2026-10-19", 22, 30],
    ["2026-10-20", 22, 30],
    ["2026-10-21", 22, 30],
    ["2026-10-22", 22, 30],
    ["2026-10-23", 24, 30],
    ["2026-10-24", 24, 30],
    ["2026-10-25", 22, 30],
    ["2026-10-31", 24, 30],
    ["2026-12-04", 24, 30],
    ["2026-03-07", 24, 30],
  ])("enforces the last end on operating date %s", (day, hour, minute) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
    const close = venueDateTimeToUtc(day, hour, minute);
    expect(bookingClosingTime(day)).toEqual(close);
    const startsAt = new Date(close.getTime() - 60 * 60_000).toISOString();
    expect(intervalFitsVenueHours(day, startsAt, close.toISOString())).toBe(true);
    expect(intervalFitsVenueHours(
      day, startsAt, new Date(close.getTime() + 1).toISOString(),
    )).toBe(false);
    for (const room of RESOURCES.filter((room) => room.bookingType === "karaoke")) {
      for (let hours = 1; hours <= 6; hours++) {
        const slots = bookingSlotsForResource(day, room.code, hours * 60, []);
        const latestStart = new Date(close.getTime() - hours * 60 * 60_000).toISOString();
        expect(slots.at(-1)?.startsAt).toBe(latestStart);
        expect(slots.every((slot) =>
          new Date(slot.startsAt).getTime() + hours * 60 * 60_000 <= close.getTime(),
        )).toBe(true);
      }
    }
  });

  it("does not let an explicit old 1 AM option bypass the karaoke cutoff", () => {
    const startsAt = venueDateTimeToUtc("2026-10-24", 23).toISOString();
    const endsAt = venueDateTimeToUtc("2026-10-24", 25).toISOString();
    expect(intervalFitsVenueHours("2026-10-24", startsAt, endsAt, { closeHour: 25 })).toBe(false);
    expect(intervalFitsVenueHours("2026-10-24", startsAt, endsAt, { bookingType: "vip" })).toBe(true);
  });

  it("keeps weekday VIP closing unchanged and rejects the old 11 PM karaoke cutoff", () => {
    const day = "2026-10-28";
    const start = venueDateTimeToUtc(day, 21, 30).toISOString();
    const oldEnd = venueDateTimeToUtc(day, 23).toISOString();
    expect(bookingClosingTime(day, "vip")).toEqual(new Date(oldEnd));
    expect(intervalFitsVenueHours(day, start, oldEnd, { closeHour: 23 })).toBe(false);
    expect(intervalFitsVenueHours(day, start, oldEnd, { bookingType: "vip" })).toBe(true);
  });

  it("rejects a late weekday kiosk checkout before creating a payment link", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected provider request"));
    await expect(bookWithCheckout({
      resourceCode: "P",
      guestName: "Weekday Closing Test",
      guestEmail: "closing@example.com",
      guestPhone: "9373214567",
      partySize: 4,
      startsAt: venueDateTimeToUtc("2026-10-28", 21, 40).toISOString(),
      durationMinutes: 60,
      sendPaymentLinkSms: true,
    })).rejects.toThrow("10:30 PM");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("checks kiosk extensions against the original operating day after midnight", () => {
    const startsAt = venueDateTimeToUtc("2026-10-24", 23, 30).toISOString();
    const interval = kioskExtensionInterval(startsAt, startsAt, 60);
    expect(() => assertKaraokeEndTime(startsAt, interval.endsAt)).not.toThrow();
    expect(() => assertKaraokeEndTime(
      startsAt, new Date(new Date(interval.endsAt).getTime() + 60_000).toISOString(),
    )).toThrow("12:30 AM");
  });

  it("rejects a direct public or kiosk checkout before contacting payment providers", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected provider request"));
    await expect(bookWithCheckout({
      resourceCode: "P",
      guestName: "Closing Time Test",
      guestEmail: "closing@example.com",
      guestPhone: "9373214567",
      partySize: 4,
      startsAt: venueDateTimeToUtc("2026-10-24", 23, 40).toISOString(),
      durationMinutes: 60,
      sendPaymentLinkSms: true,
    })).rejects.toThrow("12:30 AM");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["none", "staff_timer"] as const)("rejects late staff blocks in %s mode", async (singaMode) => {
    await expect(createStaffWalkIn({
      resourceCode: "P",
      guestName: "Closing Time Test",
      partySize: 4,
      startsAt: venueDateTimeToUtc("2026-10-24", 23, 40).toISOString(),
      durationMinutes: 60,
      markPaid: true,
      singaMode,
    })).rejects.toThrow("12:30 AM");
  });
});
