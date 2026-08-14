import { describe, expect, it } from "vitest";
import {
  buildCheckoutBookingSms,
  buildModificationPaymentSms,
  buildModifiedBookingSms,
  buildPaidBookingSms,
  buildRoomStartedSms,
} from "@/lib/sms/messages";
import { buildBookingConfirmationEmail } from "@/lib/email/booking-confirmation";
import { encodePendingModification } from "@/lib/reservations/modification-metadata";
import {
  buildVipPackage,
  encodeVipPackage,
  EVENT_HOST_VIP_CATALOG_SNAPSHOT,
} from "@/lib/vip-package";
import { reservation } from "./support/reservation";

describe("customer messages", () => {
  it("keeps the paid confirmation focused on karaoke check-in and modification", () => {
    const message = buildPaidBookingSms(reservation(), "https://booking.example");
    expect(message).toContain("Walk back to karaoke");
    expect(message).toContain("check-in tablet there");
    expect(message).toContain("up to 5 minutes before your reservation");
    expect(message).toContain("Start my room");
    expect(message).toContain("You will start only your reserved karaoke room");
    expect(message).toContain("ends at the scheduled reservation end time");
    expect(message).not.toContain("front desk");
    expect(message).toContain("non-refundable");
    expect(message).toContain("at least 24 hours before your scheduled start time");
    expect(message).toContain("/modify?id=");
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
    expect(message).toContain("up to 5 minutes before your reservation");
    expect(message).toContain("You will start only your reserved karaoke room");
    expect(message).toContain("Start my room");
    expect(message).toContain("ends at the scheduled reservation end time");
    expect(message).not.toContain("front desk");
    expect(message).toContain("This replaces the time in your previous confirmation");
    expect(message).toContain("at least 24 hours before your scheduled start time");
    expect(message).toContain("Change your reservation again here:");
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
    expect(paid).toContain("Add to your VIP package here:");
    expect(paid).toContain("/modify?id=");
    expect(paid).toContain("Existing items cannot be removed");
  });

  it("lists VIP additions and the incremental GoTab amount", () => {
    const pending = reservation({
      bookingType: "vip",
      resourceCode: "VIPL",
      resourceName: "VIP 2",
      notes: encodePendingModification({
        replacesReservationId: "original-vip",
        previousConfirmationCode: "VIPL-7654321",
        additionalAmountCents: 15_210,
        modificationKind: "vip_addons",
        nextVipAddon: "vip-package:{}",
        nextTotalCents: 78_585,
        addedItems: [
          {
            code: "wings",
            label: "Wings",
            quantity: 1,
            totalCents: 12_000,
          },
        ],
      }),
    });

    const message = buildModificationPaymentSms(
      pending,
      15_210,
      "https://pay.example",
    );
    expect(message).toContain("finish adding to your VIP package");
    expect(message).toContain("Add 1x Wings: $120.00");
    expect(message).toContain("Additional amount due: $152.10");
    expect(message).toContain("Pay for these additions here:");
    expect(message).toContain("section, date, and time do not change");
  });
});
