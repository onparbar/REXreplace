import { describe, expect, it } from "vitest";
import { buildKioskReservationHref } from "@/lib/booking/kiosk-links";

describe("check-in kiosk booking links", () => {
  it("carries the entered phone into a karaoke-only kiosk booking", () => {
    const href = buildKioskReservationHref("(330) 990-6663", "2026-08-15");
    const url = new URL(href, "https://booking.example");

    expect(url.searchParams.get("source")).toBe("checkin");
    expect(url.searchParams.get("phone")).toBe("(330) 990-6663");
    expect(url.searchParams.get("date")).toBe("2026-08-15");
    expect(decodeURIComponent(url.hash)).toBe("#Karaoke Rooms");
  });

  it("still opens the booking flow when no phone has been entered", () => {
    const url = new URL(
      buildKioskReservationHref("", "2026-08-15"),
      "https://booking.example",
    );

    expect(url.searchParams.has("phone")).toBe(false);
    expect(url.searchParams.get("source")).toBe("checkin");
  });
});
