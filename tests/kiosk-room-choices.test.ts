import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { nextKioskRoomChoices, sortKioskRoomChoices } from "@/lib/booking/kiosk-room-choices";
import { cloneVenuePricingConfig, DEFAULT_VENUE_PRICING } from "@/lib/pricing-config";
import { reservation } from "./support/reservation";
import { venueDateTimeToUtc } from "@/lib/venue-time";

const pricing = () => cloneVenuePricingConfig(DEFAULT_VENUE_PRICING);
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-25T20:00:00Z")); });
afterEach(() => vi.useRealTimers());

it("offers only karaoke rooms with one next future slot each, breaking equal-time ties by price", () => {
  const rows = nextKioskRoomChoices("2026-11-25", [], pricing());
  expect(rows.map(row => row.resourceCode)).toEqual(["DI", "GR", "OR", "P", "RR"]);
  expect(rows.every(row => row.nextAvailable?.startsAt === "2026-11-25T20:10:00.000Z")).toBe(true);
  expect(rows.map(row => row.hourlyRateCents)).toEqual([3900, 3900, 3500, 3500, 3500]);
});

it("uses earliest availability to order equal-priced rooms without dropping the cleaning buffer", () => {
  const rows = nextKioskRoomChoices("2026-11-25", [reservation({ startsAt: "2026-11-25T20:00:00Z", endsAt: "2026-11-25T22:00:00Z" })], pricing());
  expect(rows.map(row => row.resourceCode)).toEqual(["GR", "OR", "P", "RR", "DI"]);
  expect(rows.find(row => row.resourceCode === "DI")?.nextAvailable?.startsAt).toBe("2026-11-25T22:20:00.000Z");
});

it("sorts by the earliest start without mutating its input", () => {
  const rows = nextKioskRoomChoices("2026-11-25", [reservation({ startsAt: "2026-11-25T20:00:00Z", endsAt: "2026-11-25T22:00:00Z" })], pricing());
  const reversed = [...rows].reverse();
  const before = structuredClone(reversed);
  const sorted = sortKioskRoomChoices(reversed);
  expect(sorted[0].resourceCode).toBe("GR");
  expect(sorted.at(-1)?.resourceCode).toBe("DI");
  expect(reversed).toEqual(before);
});

it("applies admin prices and Friday/Saturday rates for the actual next available day", () => {
  vi.setSystemTime(new Date("2026-11-27T03:00:00Z")); // Thursday 10 PM: a full hour no longer fits.
  const config = pricing();
  config.karaoke.P.weekendHourlyCents = 9900;
  const rows = nextKioskRoomChoices("2026-11-26", [], config);
  expect(rows[0].resourceCode).toBe("P");
  expect(rows[0].hourlyRateCents).toBe(9900);
  expect(rows.every(row => row.nextAvailable?.date === "2026-11-27")).toBe(true);
  expect(rows.every(row => row.nextAvailable?.startsAt === "2026-11-27T16:00:00.000Z")).toBe(true);
});

it("protects active unpaid holds but ignores expired and cancelled attempts", () => {
  const hold = reservation({ status: "pending_payment", paymentStatus: "pending", createdAt: "2026-11-25T19:51:00Z", startsAt: "2026-11-25T20:10:00Z", endsAt: "2026-11-25T21:10:00Z" });
  const next = (r = hold) => nextKioskRoomChoices("2026-11-25", [r], pricing()).find(row => row.resourceCode === "DI")?.nextAvailable?.startsAt;
  expect(next()).toBe("2026-11-25T21:30:00.000Z");
  expect(next({ ...hold, createdAt: "2026-11-25T19:49:00Z" })).toBe("2026-11-25T20:10:00.000Z");
  expect(next({ ...hold, status: "cancelled" })).toBe("2026-11-25T20:10:00.000Z");
});

it("does not recommend a start that runs past closing, including after midnight", () => {
  vi.setSystemTime(new Date("2026-11-28T03:25:00Z"));
  expect(nextKioskRoomChoices("2026-11-27", [], pricing())[0].nextAvailable?.startsAt).toBe("2026-11-28T03:30:00.000Z");
  vi.setSystemTime(new Date("2026-11-28T03:31:00Z"));
  expect(nextKioskRoomChoices("2026-11-27", [], pricing()).every(row => row.nextAvailable?.date === "2026-11-28")).toBe(true);
});

it("shows a fully booked room as unavailable and keeps it behind available choices", () => {
  const blocks = Array.from({ length: 7 }, (_, i) => {
    const date = new Date("2026-11-25T12:00:00Z"); date.setUTCDate(date.getUTCDate() + i);
    const day = date.toISOString().slice(0, 10);
    return reservation({ id: `blocked-${i}`, resourceCode: "DI", startsAt: venueDateTimeToUtc(day, 11).toISOString(), endsAt: venueDateTimeToUtc(day, 25).toISOString() });
  });
  const rows = nextKioskRoomChoices("2026-11-25", blocks, pricing());
  expect(rows.at(-1)).toMatchObject({ resourceCode: "DI", nextAvailable: null });
  expect(rows.slice(0, 4).every(row => row.nextAvailable)).toBe(true);
});
