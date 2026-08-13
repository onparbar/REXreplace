import { afterEach, describe, expect, it, vi } from "vitest";
import { bookingSlotsForResource } from "@/lib/reservations/availability";
import {
  CUSTOMER_MODIFICATION_LEAD_MINUTES,
  customerModificationStartError,
} from "@/lib/reservations/customer-policy";
import { venueDateTimeToUtc } from "@/lib/venue-time";

afterEach(() => vi.useRealTimers());

describe("customer modification policy", () => {
  it("rejects changes inside 24 hours and permits the exact boundary", () => {
    const now = venueDateTimeToUtc("2026-08-13", 11);
    expect(
      customerModificationStartError(
        venueDateTimeToUtc("2026-08-14", 10, 59),
        now,
      ),
    ).toContain("at least 24 hours");
    expect(
      customerModificationStartError(
        venueDateTimeToUtc("2026-08-14", 11),
        now,
      ),
    ).toBeNull();
  });

  it("filters karaoke modification choices to starts at least 24 hours away", () => {
    vi.useFakeTimers();
    vi.setSystemTime(venueDateTimeToUtc("2026-08-13", 15, 5));

    const slots = bookingSlotsForResource("2026-08-14", "DI", 60, [], {
      minimumLeadMinutes: CUSTOMER_MODIFICATION_LEAD_MINUTES,
    });

    expect(slots.at(0)?.startsAt).toBe(
      venueDateTimeToUtc("2026-08-14", 15, 10).toISOString(),
    );
    expect(
      slots.every(
        (slot) =>
          new Date(slot.startsAt).getTime() >=
          Date.now() + CUSTOMER_MODIFICATION_LEAD_MINUTES * 60_000,
      ),
    ).toBe(true);
  });
});
