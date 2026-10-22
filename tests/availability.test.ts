import { afterEach, describe, expect, it, vi } from "vitest";
import {
  bookingSlotsForResource,
  nextAvailableSlotForResource,
  overlapsExisting,
} from "@/lib/reservations/availability";
import { venueDateTimeToUtc } from "@/lib/venue-time";
import { reservation } from "./support/reservation";

afterEach(() => vi.useRealTimers());

describe("reservation availability", () => {
  it.each(["DI", "VIPS", "VIPL"])("%s permits back-to-back bookings and rejects actual overlaps", (resourceCode) => {
    const existing = reservation({ resourceCode, startsAt: "2026-08-15T18:00:00Z", endsAt: "2026-08-15T19:00:00Z" });
    for (const [start, end, overlaps] of [
      ["17:00", "18:00", false], ["17:00", "18:01", true],
      ["19:00", "20:00", false], ["18:59", "20:00", true],
    ] as const) {
      expect(overlapsExisting([existing], resourceCode, `2026-08-15T${start}:00Z`, `2026-08-15T${end}:00Z`)).toBe(overlaps);
    }
  });

  it("ignores completed and cancelled reservations", () => {
    const inactive = reservation({ status: "completed" });
    expect(
      overlapsExisting(
        [inactive],
        "DI",
        inactive.startsAt,
        inactive.endsAt,
      ),
    ).toBe(false);
  });

  it("does not let one room block a different room", () => {
    const disco = reservation({ resourceCode: "DI" });
    expect(
      overlapsExisting([disco], "OR", disco.startsAt, disco.endsAt),
    ).toBe(false);
  });

  it("holds unpaid checkout reservations for 10 minutes", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-11T18:09:59.000Z"));
    const pending = reservation({
      paymentStatus: "pending",
      status: "pending_payment",
      createdAt: "2026-08-11T18:00:00.000Z",
    });
    expect(
      overlapsExisting([pending], "DI", pending.startsAt, pending.endsAt),
    ).toBe(true);

    vi.setSystemTime(new Date("2026-08-11T18:10:00.000Z"));
    expect(
      overlapsExisting([pending], "DI", pending.startsAt, pending.endsAt),
    ).toBe(false);
  });

  it("does not expire a paid reservation awaiting status synchronization", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-11T19:00:00.000Z"));
    const paidPending = reservation({
      paymentStatus: "paid",
      status: "pending_payment",
      createdAt: "2026-08-11T18:00:00.000Z",
    });
    expect(
      overlapsExisting(
        [paidPending],
        "DI",
        paidPending.startsAt,
        paidPending.endsAt,
      ),
    ).toBe(true);
  });

  it("offers Friday and Saturday slots through 1 AM", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-11T15:00:00.000Z"));
    const slots = bookingSlotsForResource("2026-08-14", "DI", 60, []);
    const midnight = venueDateTimeToUtc("2026-08-14", 24).toISOString();
    const twelveTen = venueDateTimeToUtc("2026-08-14", 24, 10).toISOString();
    expect(slots.some((slot) => slot.startsAt === midnight)).toBe(true);
    expect(slots.some((slot) => slot.startsAt === twelveTen)).toBe(false);
  });

  it("treats post-midnight reservations as part of the prior operating day", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-11T15:00:00.000Z"));
    const startsAt = venueDateTimeToUtc("2026-08-14", 23, 59).toISOString();
    const endsAt = venueDateTimeToUtc("2026-08-14", 25).toISOString();
    const existing = reservation({ startsAt, endsAt });
    const slots = bookingSlotsForResource("2026-08-14", "DI", 60, [existing]);
    expect(
      slots.find(
        (slot) =>
          slot.startsAt === venueDateTimeToUtc("2026-08-14", 23).toISOString(),
      )?.available,
    ).toBe(false);
  });

  it("never shows elapsed slots for the active operating day", () => {
    vi.useFakeTimers();
    vi.setSystemTime(venueDateTimeToUtc("2026-08-14", 23, 35));
    const slots = bookingSlotsForResource("2026-08-14", "DI", 60, []);
    expect(slots.every((slot) => new Date(slot.startsAt) > new Date())).toBe(true);
  });

  it("finds the first VIP slot after a fully blocked day", () => {
    vi.useFakeTimers();
    vi.setSystemTime(venueDateTimeToUtc("2026-08-11", 8));
    const blocked = reservation({
      resourceCode: "VIPL",
      bookingType: "vip",
      startsAt: venueDateTimeToUtc("2026-08-14", 11).toISOString(),
      endsAt: venueDateTimeToUtc("2026-08-14", 21).toISOString(),
      durationMinutes: 600,
    });

    const next = nextAvailableSlotForResource(
      "2026-08-13",
      7,
      "VIPL",
      120,
      [blocked],
    );

    expect(next).toEqual({
      date: "2026-08-15",
      startsAt: venueDateTimeToUtc("2026-08-15", 11).toISOString(),
      label: "11:00 AM",
    });
  });
});
