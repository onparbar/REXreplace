import { afterEach, describe, expect, it, vi } from "vitest";
import { bookingSlotsForResource } from "@/lib/reservations/availability";
import {
  VIP_BOOKING_LEAD_MINUTES,
  vipServiceHoursForDay,
  vipStartPolicyError,
} from "@/lib/vip-booking-policy";
import { CUSTOMER_MODIFICATION_LEAD_MINUTES } from "@/lib/reservations/customer-policy";
import { venueDateTimeToUtc } from "@/lib/venue-time";

afterEach(() => vi.useRealTimers());

describe("VIP booking policy", () => {
  it("requires 12 full hours of notice for a new reservation", () => {
    const now = venueDateTimeToUtc("2026-08-14", 8);
    expect(
      vipStartPolicyError(venueDateTimeToUtc("2026-08-14", 19, 50), "2026-08-14", {
        now,
        minimumLeadMinutes: VIP_BOOKING_LEAD_MINUTES,
      }),
    ).toContain("12 hours");
    expect(
      vipStartPolicyError(venueDateTimeToUtc("2026-08-14", 20), "2026-08-14", {
        now,
        minimumLeadMinutes: VIP_BOOKING_LEAD_MINUTES,
      }),
    ).toBeNull();
  });

  it("sets the correct kitchen close and latest start by weekday", () => {
    const friday = vipServiceHoursForDay("2026-08-14");
    const sunday = vipServiceHoursForDay("2026-08-16");

    expect(friday.kitchenClosesAt.toISOString()).toBe(
      venueDateTimeToUtc("2026-08-14", 22, 30).toISOString(),
    );
    expect(friday.latestStartAt.toISOString()).toBe(
      venueDateTimeToUtc("2026-08-14", 20, 30).toISOString(),
    );
    expect(sunday.kitchenClosesAt.toISOString()).toBe(
      venueDateTimeToUtc("2026-08-16", 20, 30).toISOString(),
    );
    expect(sunday.latestStartAt.toISOString()).toBe(
      venueDateTimeToUtc("2026-08-16", 18, 30).toISOString(),
    );
  });

  it("offers the cutoff slot but no later VIP slots", () => {
    vi.useFakeTimers();
    vi.setSystemTime(venueDateTimeToUtc("2026-08-11", 8));

    const friday = bookingSlotsForResource("2026-08-14", "VIPL", 120, []);
    const sunday = bookingSlotsForResource("2026-08-16", "VIPL", 120, []);

    expect(friday.at(-1)?.startsAt).toBe(
      venueDateTimeToUtc("2026-08-14", 20, 30).toISOString(),
    );
    expect(sunday.at(-1)?.startsAt).toBe(
      venueDateTimeToUtc("2026-08-16", 18, 30).toISOString(),
    );
  });

  it("supports the stricter 24-hour reschedule lead time", () => {
    const now = venueDateTimeToUtc("2026-08-12", 11);
    const tooSoon = venueDateTimeToUtc("2026-08-13", 10, 50);
    const allowed = venueDateTimeToUtc("2026-08-13", 11);

    expect(
      vipStartPolicyError(tooSoon, "2026-08-13", {
        now,
        minimumLeadMinutes: CUSTOMER_MODIFICATION_LEAD_MINUTES,
      }),
    ).toContain("24 hours");
    expect(
      vipStartPolicyError(allowed, "2026-08-13", {
        now,
        minimumLeadMinutes: CUSTOMER_MODIFICATION_LEAD_MINUTES,
      }),
    ).toBeNull();
  });
});
