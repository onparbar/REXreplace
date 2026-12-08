import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resourceByCode, staffBookingDurationRange } from "@/lib/constants";
import { PUBLIC_BOOKING_RESOURCES, isPubliclyBookable } from "@/lib/public-booking";

it("removes both VIP sections from the guest catalog while retaining all karaoke rooms", () => {
  expect(PUBLIC_BOOKING_RESOURCES.map(room => room.code)).toEqual(["DI", "GR", "OR", "P", "RR"]);
});

it("opens the catalog rather than an empty details page for a hidden or unknown room link", () => {
  const source = readFileSync(new URL("../src/components/book/CustomerBookingPage.tsx", import.meta.url), "utf8");
  expect(source).toContain('useState<Step>(initialResource ? "details" : "packages")');
});

it("keeps the public footer, refund policy, and link description karaoke-only", () => {
  const source = readFileSync(new URL("../src/components/book/CustomerBookingPage.tsx", import.meta.url), "utf8");
  const footer = source.slice(source.indexOf('<footer className="customer-policy-footer">'), source.indexOf('{step === "details"'));
  const policy = source.slice(source.indexOf('{showBookingPolicy && ('));
  expect(footer).not.toMatch(/\bVIP\b/i);
  expect(policy).not.toMatch(/\bVIP\b/i);
  expect(policy).toContain("All karaoke reservations are non-refundable");
  expect(policy).toContain("24 hours");
  expect(policy).toContain("21+ after 10:00 PM");
  const layout = readFileSync(new URL("../src/app/layout.tsx", import.meta.url), "utf8");
  expect(layout).toContain('description: "Book private karaoke rooms at On Par Entertainment"');
});

it.each(["VIPL", "VIPS"])("preserves %s for existing bookings and staff use", code => {
  const room = resourceByCode(code)!;
  expect(room.bookingType).toBe("vip");
  expect(isPubliclyBookable(room)).toBe(false);
  expect(staffBookingDurationRange(room)).toEqual({ minHours: 2, maxHours: 6 });
});
