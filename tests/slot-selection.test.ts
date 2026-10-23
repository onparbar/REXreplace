import { describe, expect, it } from "vitest";
import { selectedBookingSlotIndex } from "@/lib/reservations/slot-selection";

const slots = [
  { startsAt: "2026-10-24T15:00:00Z", available: true },
  { startsAt: "2026-10-24T23:00:00Z", available: true },
];

describe("explicit karaoke time selection", () => {
  it("does not default a new karaoke booking to 11 AM", () => {
    expect(selectedBookingSlotIndex(slots, null, false)).toBe(-1);
  });
  it("preserves an explicitly chosen evening time on refresh", () => {
    expect(selectedBookingSlotIndex(slots, slots[1].startsAt, false)).toBe(1);
  });
  it("does not silently switch an unavailable choice to a morning time", () => {
    expect(selectedBookingSlotIndex([
      slots[0], { ...slots[1], available: false },
    ], slots[1].startsAt, false)).toBe(-1);
  });
  it("requires a new selection after the chosen date changes", () => {
    expect(selectedBookingSlotIndex(slots, "2026-10-25T23:00:00Z", false)).toBe(-1);
  });
  it("retains the existing VIP next-available behavior", () => {
    expect(selectedBookingSlotIndex(slots, null, true)).toBe(0);
    expect(selectedBookingSlotIndex([], null, true)).toBe(-1);
  });
});
