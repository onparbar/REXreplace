import { describe, expect, it } from "vitest";
import {
  KARAOKE_MAX_BOOKING_HOURS,
  RESOURCES,
  resourceByCode,
  staffBookingDurationRange,
} from "@/lib/constants";
import { displayBookingTotalCents } from "@/lib/pricing";
import { bookingSlotsForResource } from "@/lib/reservations/availability";

describe("booking duration policy", () => {
  it("offers private karaoke in full hours through six hours", () => {
    const karaokeRooms = RESOURCES.filter(
      (resource) => resource.bookingType === "karaoke",
    );

    expect(KARAOKE_MAX_BOOKING_HOURS).toBe(6);
    expect(karaokeRooms).toHaveLength(5);
    for (const room of karaokeRooms) {
      expect(room.minHours).toBe(1);
      expect(room.maxHours).toBe(6);
    }
  });

  it("keeps VIP seating fixed at two hours", () => {
    const vipSections = RESOURCES.filter(
      (resource) => resource.bookingType === "vip",
    );

    expect(vipSections).toHaveLength(2);
    for (const section of vipSections) {
      expect(section.minHours).toBe(2);
      expect(section.maxHours).toBe(2);
    }
  });

  it("allows staff to reserve VIP seating for two through six hours", () => {
    const vipSections = RESOURCES.filter(
      (resource) => resource.bookingType === "vip",
    );

    for (const section of vipSections) {
      expect(staffBookingDurationRange(section)).toEqual({
        minHours: 2,
        maxHours: 6,
      });
    }
  });

  it("builds six-hour karaoke availability without bypassing closing time", () => {
    const slots = bookingSlotsForResource("2026-09-02", "GR", 360, []);

    expect(slots.find((slot) => slot.label === "4:30 PM")?.available).toBe(true);
    expect(slots.some((slot) => slot.label === "4:40 PM")).toBe(false);
  });

  it("prices all six hours using the selected date's rate", () => {
    const gemRoom = resourceByCode("GR")!;

    expect(displayBookingTotalCents(gemRoom, "2026-09-02", 6)).toBe(23_400);
    expect(displayBookingTotalCents(gemRoom, "2026-09-04", 6)).toBe(47_400);
  });
});
