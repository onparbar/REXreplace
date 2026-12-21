import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bookingSlotsForResource, intervalFitsVenueHours } from "@/lib/reservations/availability";
import { assertKaraokeEndTime, bookingClosingTime, bookingOpeningTime } from "@/lib/reservations/venue-hours";
import { venueDateTimeToUtc } from "@/lib/venue-time";
import { reservation } from "./support/reservation";
import { reservationDayExtensionChoices } from "@/lib/booking/reservation-day-extension-preview";
import { DEFAULT_VENUE_PRICING } from "@/lib/pricing-config";
import { bookWithCheckout } from "@/lib/booking/checkout";

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-21T17:00:00Z")); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe.each([
  ["2026-12-24", 11, 15],
  ["2026-12-25", 16, 22],
] as const)("karaoke holiday hours on %s", (day, opens, closes) => {
  it("uses the requested Eastern-time boundaries, including exact closing", () => {
    const start = venueDateTimeToUtc(day, opens);
    const end = venueDateTimeToUtc(day, closes);
    expect(bookingOpeningTime(day)).toEqual(start);
    expect(bookingClosingTime(day)).toEqual(end);
    expect(intervalFitsVenueHours(day, start.toISOString(), end.toISOString())).toBe(true);
    expect(intervalFitsVenueHours(day, new Date(start.getTime() - 1).toISOString(), end.toISOString())).toBe(false);
    expect(intervalFitsVenueHours(day, start.toISOString(), new Date(end.getTime() + 1).toISOString())).toBe(false);
    expect(intervalFitsVenueHours(day, venueDateTimeToUtc(day, opens - 1).toISOString(), end.toISOString(), { openHour: 0, closeHour: 26 })).toBe(false);
    expect(intervalFitsVenueHours(day, start.toISOString(), venueDateTimeToUtc(day, closes + 1).toISOString(), { openHour: 0, closeHour: 26 })).toBe(false);
  });

  it.each(["DI", "GR", "OR", "P", "RR"])("restricts every %s booking duration and prevents options from widening hours", code => {
    const start = venueDateTimeToUtc(day, opens).getTime();
    const end = venueDateTimeToUtc(day, closes).getTime();
    for (let hours = 1; hours <= 6; hours++) {
      const slots = bookingSlotsForResource(day, code, hours * 60, [], { openHour: 0, closeHour: 26 });
      if (hours > closes - opens) { expect(slots).toEqual([]); continue; }
      expect(slots[0]?.startsAt).toBe(new Date(start).toISOString());
      expect(slots.at(-1)?.startsAt).toBe(new Date(end - hours * 60 * 60_000).toISOString());
      expect(slots.every(slot => Date.parse(slot.startsAt) >= start && Date.parse(slot.startsAt) + hours * 60 * 60_000 <= end)).toBe(true);
    }
  });

  it("retains room conflicts and the twenty-minute reset buffer", () => {
    const existing = reservation({ startsAt: venueDateTimeToUtc(day, opens + 1).toISOString(), endsAt: venueDateTimeToUtc(day, opens + 2).toISOString() });
    const slots = bookingSlotsForResource(day, "DI", 60, [existing]);
    expect(slots.find(slot => slot.startsAt === venueDateTimeToUtc(day, opens).toISOString())?.available).toBe(false);
    expect(slots.find(slot => slot.startsAt === venueDateTimeToUtc(day, opens + 2, 10).toISOString())?.available).toBe(false);
    expect(slots.find(slot => slot.startsAt === venueDateTimeToUtc(day, opens + 2, 20).toISOString())?.available).toBe(true);
  });

  it("offers the exact opening and closing edges with closure holds offset by their existing reset buffers", () => {
    const closingHold = reservation({ startsAt: venueDateTimeToUtc(day, closes, 20).toISOString(), endsAt: venueDateTimeToUtc(day, closes + 2).toISOString(), gotabSyncStatus: "staff_event_booking", priceCents: 0 });
    const holds = [closingHold];
    if (opens > 11) holds.push(reservation({ startsAt: venueDateTimeToUtc(day, 11).toISOString(), endsAt: venueDateTimeToUtc(day, opens - 1, 40).toISOString(), gotabSyncStatus: "staff_event_booking", priceCents: 0 }));
    const slots = bookingSlotsForResource(day, "DI", 60, holds);
    expect(slots[0]).toMatchObject({ startsAt: venueDateTimeToUtc(day, opens).toISOString(), available: true });
    expect(slots.at(-1)).toMatchObject({ startsAt: venueDateTimeToUtc(day, closes - 1).toISOString(), available: true });
  });

  it("blocks direct checkout outside the exception before making a provider request", async () => {
    const provider = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected provider request"));
    for (const startHour of [opens - 1, closes]) {
      await expect(bookWithCheckout({ resourceCode: "P", guestName: "Holiday Test", guestPhone: "9373214567", guestEmail: "holiday@example.com", partySize: 4,
        startsAt: venueDateTimeToUtc(day, startHour).toISOString(), durationMinutes: 60, sendPaymentLinkSms: true,
      })).rejects.toThrow(`Karaoke rooms on ${day}`);
    }
    expect(provider).not.toHaveBeenCalled();
  });

  it("rejects room-timer overrides or extensions beyond holiday closing", () => {
    const start = venueDateTimeToUtc(day, closes - 1).toISOString();
    expect(() => assertKaraokeEndTime(start, venueDateTimeToUtc(day, closes).toISOString())).not.toThrow();
    expect(() => assertKaraokeEndTime(start, venueDateTimeToUtc(day, closes, 1).toISOString())).toThrow(day);
    const source = reservation({ resourceCode: "P", durationMinutes: 60, startsAt: start, endsAt: venueDateTimeToUtc(day, closes).toISOString() });
    const choices = reservationDayExtensionChoices(source, [], DEFAULT_VENUE_PRICING, venueDateTimeToUtc(day, closes - 1, 30));
    expect(choices).not.toHaveLength(0);
    expect(choices.every(choice => !choice.available)).toBe(true);
  });
});

it("does not change VIPs, adjacent days, or holidays in another year", () => {
  expect(bookingOpeningTime("2026-12-25", "vip")).toEqual(venueDateTimeToUtc("2026-12-25", 11));
  expect(bookingClosingTime("2026-12-24", "vip")).toEqual(venueDateTimeToUtc("2026-12-24", 23));
  expect(bookingClosingTime("2026-12-25", "vip")).toEqual(venueDateTimeToUtc("2026-12-25", 25));
  expect(bookingClosingTime("2026-12-23")).toEqual(venueDateTimeToUtc("2026-12-23", 22, 30));
  expect(bookingClosingTime("2026-12-26")).toEqual(venueDateTimeToUtc("2026-12-26", 24, 30));
  expect(bookingClosingTime("2027-12-24")).toEqual(venueDateTimeToUtc("2027-12-24", 24, 30));
  expect(bookingOpeningTime("2027-12-25")).toEqual(venueDateTimeToUtc("2027-12-25", 11));
});
