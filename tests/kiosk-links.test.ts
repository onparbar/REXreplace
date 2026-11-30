import { describe, expect, it } from "vitest";
import { buildKioskReservationHref, buildKioskRoomHref } from "@/lib/booking/kiosk-links";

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

  it("keeps the dedicated buy kiosk in the karaoke SMS checkout flow", () => {
    const url = new URL(buildKioskReservationHref("", "2026-11-25", "buy"), "https://onparbookings.com");
    expect(url.searchParams.get("source")).toBe("buy");
    expect(url.searchParams.get("date")).toBe("2026-11-25");
    expect(url.searchParams.has("phone")).toBe(false);
    expect(decodeURIComponent(url.hash)).toBe("#Karaoke Rooms");
  });

  it("carries a quick room and time choice into the existing kiosk booking flow", () => {
    const url = new URL(buildKioskRoomHref("DI", "2026-11-27", "2026-11-27T16:00:00Z"), "https://onparbookings.com");
    expect(url.searchParams.get("source")).toBe("buy");
    expect(url.searchParams.get("room")).toBe("DI");
    expect(url.searchParams.get("date")).toBe("2026-11-27");
    expect(url.searchParams.get("startsAt")).toBe("2026-11-27T16:00:00Z");
    expect(url.searchParams.get("quick")).toBe("1");
    expect(url.hash).toBe("");
  });
});
