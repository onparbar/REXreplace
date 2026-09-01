import { describe, expect, it } from "vitest";
import {
  RESOURCES,
  staffBookingDurationRange,
} from "@/lib/constants";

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
});
