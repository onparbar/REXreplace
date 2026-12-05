import { describe, expect, it } from "vitest";
import {
  buildCheckoutBookingSms,
  buildExpiredCheckoutSms,
  buildExpiredVipAddonCheckoutSms,
  buildModifiedBookingSms,
  buildPaidBookingSms,
  buildRoomStartedSms,
} from "@/lib/sms/messages";
import { buildBookingConfirmationEmail } from "@/lib/email/booking-confirmation";
import {
  buildVipPackage,
  encodeVipPackage,
  EVENT_HOST_VIP_CATALOG_SNAPSHOT,
} from "@/lib/vip-package";
import { reservation } from "./support/reservation";

describe("customer messages", () => {
  it.each([
    [
      "2026-10-25T00:20:00Z",
      "2026-10-25T01:20:00Z",
      "Sat Oct 24 8:20 PM – 9:20 PM",
    ],
    [
      "2026-12-05T00:00:00Z",
      "2026-12-05T03:00:00Z",
      "Fri Dec 4 7:00 PM – 10:00 PM",
    ],
    [
      "2026-01-11T01:20:00Z",
      "2026-01-11T02:20:00Z",
      "Sat Jan 10 8:20 PM – 9:20 PM",
    ],
    [
      "2026-11-01T05:20:00Z",
      "2026-11-01T07:20:00Z",
      "Sun Nov 1 1:20 AM – 2:20 AM",
    ],
    [
      "2027-01-01T01:20:00Z",
      "2027-01-01T02:20:00Z",
      "Thu Dec 31 8:20 PM – 9:20 PM",
    ],
  ])(
    "uses the venue date for every booking SMS starting at %s",
    (startsAt, endsAt, expected) => {
      for (const bookingType of ["karaoke", "vip"] as const) {
        const booking = reservation({ startsAt, endsAt, bookingType });
        for (const message of [
          buildCheckoutBookingSms(booking, "https://pay.example"),
          buildPaidBookingSms(booking, "https://booking.example"),
          buildModifiedBookingSms(booking, "https://booking.example"),
        ]) {
          expect(message).toContain(expected);
        }
      }
    },
  );

  it("keeps the paid confirmation focused on karaoke check-in and modification", () => {
    const message = buildPaidBookingSms(reservation(), "https://booking.example");
    expect(message).toContain("Walk back to karaoke");
    expect(message).toContain("booking phone number on the kiosk in the public karaoke space (not your room)");
    expect(message).toContain("up to 5 minutes early");
    expect(message).toContain("Start my room");
    expect(message).toContain("ends at the scheduled time above");
    expect(message).not.toContain("front desk");
    expect(message).toContain("No refunds");
    expect(message).toContain("Changes close 24 hours before your start time");
    expect(message).toContain("/modify?id=");
    expect(message).not.toContain("/checkin");
    expect(message).not.toContain("Check in here");
    expect(message).not.toContain("your karaoke code is");
  });

  it("confirms the guest started only the reserved room", () => {
    const message = buildRoomStartedSms(reservation());
    expect(message).toContain("Disco Inferno started");
    expect(message).toContain("You started only your reserved karaoke room");
    expect(message).toContain("Your reservation ends at 7:00 PM");
    expect(message).not.toContain("room code");
    expect(message).not.toContain("min, ends around");
  });

  it("makes an updated confirmation replace the previous time", () => {
    const message = buildModifiedBookingSms(reservation(), "https://booking.example");
    expect(message).toContain("Walk back to karaoke");
    expect(message).toContain("booking phone number on the kiosk in the public karaoke space (not your room)");
    expect(message).toContain("up to 5 minutes early");
    expect(message).toContain("Start my room");
    expect(message).toContain("ends at the scheduled time above");
    expect(message).not.toContain("front desk");
    expect(message).toContain("This replaces your previous time");
    expect(message).toContain("Further changes close 24 hours before your start time");
    expect(message).not.toContain("/checkin");
  });

  it("sends an expired checkout back to current availability", () => {
    const message = buildExpiredCheckoutSms("https://booking.example");
    expect(message).toContain("10-minute checkout expired");
    expect(message).toContain("No payment or reservation change was completed");
    expect(message).toContain("https://booking.example");
    expect(message).not.toContain("pay.example");
  });

  it("keeps the original VIP booking when an add-on checkout expires", () => {
    const message = buildExpiredVipAddonCheckoutSms(
      "https://booking.example",
    );
    expect(message).toContain("VIP add-on checkout expired");
    expect(message).toContain(
      "original paid VIP reservation and package are unchanged",
    );
    expect(message).not.toContain("time is no longer held");
  });

  it("uses the self-start flow in karaoke confirmation emails", () => {
    const email = buildBookingConfirmationEmail({
      reservation: reservation(),
      appOrigin: "https://booking.example",
    });

    expect(email.text).toContain("up to 5 minutes before your reservation");
    expect(email.text).toContain("tap Start my room");
    expect(email.text).toContain("ends at the scheduled reservation end time");
    expect(email.html).toContain("Start my room");
    expect(email.text).not.toContain("room code");
  });

  it("gives paid VIP guests an add-only modification link", () => {
    const vipPackage = buildVipPackage(
      {
        foodItems: [],
        dessertQuantity: 0,
        miniGolfQuantity: 0,
        drinkCardCents: 50_000,
      },
      EVENT_HOST_VIP_CATALOG_SNAPSHOT,
    );
    const vip = reservation({
      bookingType: "vip",
      resourceCode: "VIPL",
      resourceName: "VIP 2",
      durationMinutes: 120,
      vipAddon: encodeVipPackage(vipPackage),
      priceCents: vipPackage.totalCents,
    });

    const checkout = buildCheckoutBookingSms(vip, "https://pay.example");
    const paid = buildPaidBookingSms(vip, "https://booking.example");

    expect(checkout).toContain("confirmation link lets you add package items");
    expect(checkout).toContain("section, date, and time cannot be changed");
    expect(paid).toContain("you may add package items only");
    expect(paid).toContain("/modify?id=");
    expect(paid).toContain("existing items, section, date, and time cannot be changed");
  });
});
