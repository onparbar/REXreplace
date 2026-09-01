import { describe, expect, it } from "vitest";
import {
  RESOURCES,
  resourceByCode,
  staffBookingDurationRange,
} from "@/lib/constants";
import { staffBookingTotalCents } from "@/lib/pricing";

describe("staff VIP duration policy", () => {
  it("allows staff to reserve VIP seating for two through six hours", () => {
    const vipSections = RESOURCES.filter(
      (resource) => resource.bookingType === "vip",
    );

    expect(vipSections).toHaveLength(2);
    for (const section of vipSections) {
      expect(section.minHours).toBe(2);
      expect(section.maxHours).toBe(2);
      expect(staffBookingDurationRange(section)).toEqual({
        minHours: 2,
        maxHours: 6,
      });
    }
  });

  it("leaves the existing karaoke staff duration range unchanged", () => {
    const karaokeRooms = RESOURCES.filter(
      (resource) => resource.bookingType === "karaoke",
    );

    for (const room of karaokeRooms) {
      expect(staffBookingDurationRange(room)).toEqual({
        minHours: 1,
        maxHours: 6,
      });
    }
  });

  it("records the $500 minimum for a paid VIP block at every staff duration", () => {
    const vip = resourceByCode("VIPL")!;

    expect(staffBookingTotalCents(vip, "2026-09-01", 2)).toBe(50_000);
    expect(staffBookingTotalCents(vip, "2026-09-01", 6)).toBe(50_000);
  });
});
