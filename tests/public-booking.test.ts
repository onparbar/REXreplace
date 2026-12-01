import { expect, it } from "vitest";
import { resourceByCode, staffBookingDurationRange } from "@/lib/constants";
import { PUBLIC_BOOKING_RESOURCES, isPubliclyBookable } from "@/lib/public-booking";

it("removes both VIP sections from the guest catalog while retaining all karaoke rooms", () => {
  expect(PUBLIC_BOOKING_RESOURCES.map(room => room.code)).toEqual(["DI", "GR", "OR", "P", "RR"]);
});

it.each(["VIPL", "VIPS"])("preserves %s for existing bookings and staff use", code => {
  const room = resourceByCode(code)!;
  expect(room.bookingType).toBe("vip");
  expect(isPubliclyBookable(room)).toBe(false);
  expect(staffBookingDurationRange(room)).toEqual({ minHours: 2, maxHours: 6 });
});
