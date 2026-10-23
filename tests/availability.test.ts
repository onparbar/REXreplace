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
  it("allows exactly 20 minutes of cleaning time and rejects 19 minutes", () => {
    const existing = reservation({
      startsAt: "2026-08-15T18:00:00.000Z",
      endsAt: "2026-08-15T19:00:00.000Z",
    });
    expect(
      overlapsExisting(
        [existing],
        "DI",
        "2026-08-15T16:40:00.000Z",
        "2026-08-15T17:40:00.000Z",
      ),
    ).toBe(false);
    expect(
      overlapsExisting(
        [existing],
        "DI",
        "2026-08-15T16:41:00.000Z",
        "2026-08-15T17:41:00.000Z",
      ),
    ).toBe(true);
    expect(
      overlapsExisting(
        [existing],
        "DI",
        "2026-08-15T19:20:00.000Z",
        "2026-08-15T20:20:00.000Z",
      ),
    ).toBe(false);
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

  it("offers Friday and Saturday karaoke ending no later than 12:30 AM", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-11T15:00:00.000Z"));
    const slots = bookingSlotsForResource("2026-08-14", "DI", 60, []);
    const lastStart = venueDateTimeToUtc("2026-08-14", 23, 30).toISOString();
    const tooLate = venueDateTimeToUtc("2026-08-14", 23, 40).toISOString();
    expect(slots.some((slot) => slot.startsAt === lastStart)).toBe(true);
    expect(slots.some((slot) => slot.startsAt === tooLate)).toBe(false);
  });

  it("treats post-midnight reservations as part of the prior operating day", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-11T15:00:00.000Z"));
    const startsAt = venueDateTimeToUtc("2026-08-14", 24, 10).toISOString();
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
      endsAt: venueDateTimeToUtc("2026-08-14", 20, 30).toISOString(),
      durationMinutes: 570,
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
