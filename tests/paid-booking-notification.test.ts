import { describe, expect, it } from "vitest";
import {
  buildPaidBookingNotificationEmail,
  isPaidBookingNotificationEligible,
} from "@/lib/email/paid-booking-notification";
import { encodePendingKioskExtension } from "@/lib/reservations/kiosk-extension-metadata";
import { encodePendingModification } from "@/lib/reservations/modification-metadata";
import {
  buildVipPackage,
  encodeVipPackage,
  EVENT_HOST_VIP_CATALOG_SNAPSHOT,
} from "@/lib/vip-package";
import { reservation } from "./support/reservation";

function paidGoTabBooking() {
  return reservation({
    gotabTabUuid: "gotab-tab-123",
    gotabReference: "gotab-tab-123",
    gotabSyncStatus: "paid_matched;checkout_amount_cents=7900",
  });
}

describe("paid booking owner notifications", () => {
  it("accepts real customer-paid karaoke and VIP bookings", () => {
    expect(isPaidBookingNotificationEligible(paidGoTabBooking())).toBe(true);
    expect(
      isPaidBookingNotificationEligible(
        { ...paidGoTabBooking(), bookingType: "vip", resourceCode: "VIPL" },
      ),
    ).toBe(true);
  });

  it("rejects unpaid, cancelled, voided, staff-entered, REX, and extension records", () => {
    const base = paidGoTabBooking();
    const ineligible = [
      { ...base, paymentStatus: "pending" as const },
      { ...base, status: "cancelled" as const },
      { ...base, gotabTabUuid: null },
      { ...base, gotabSyncStatus: "voided" },
      { ...base, gotabSyncStatus: "staff_payment_confirmed" },
      { ...base, notes: "Walk-in (staff)" },
      { ...base, gotabSyncStatus: "rex_imported", gotabReference: "rex:123" },
      {
        ...base,
        notes: encodePendingKioskExtension({
          sourceReservationId: "source-reservation",
          sourceSessionId: "source-session",
          durationMinutes: 60,
        }),
      },
      {
        ...base,
        notes: encodePendingModification({
          replacesReservationId: "old-reservation",
          previousConfirmationCode: "DI-7654321",
          additionalAmountCents: 1_000,
        }),
      },
      {
        ...base,
        bookingType: "vip" as const,
        vipBookingKind: "event" as const,
      },
    ];

    for (const booking of ineligible) {
      expect(isPaidBookingNotificationEligible(booking)).toBe(false);
    }
  });

  it("builds a concise, escaped operational email with VIP package details", () => {
    const vipPackage = buildVipPackage(
      {
        foodItems: [{ code: "wings", quantity: 2 }],
        dessertQuantity: 0,
        miniGolfQuantity: 0,
        drinkCardCents: 30_000,
      },
      EVENT_HOST_VIP_CATALOG_SNAPSHOT,
    );
    const email = buildPaidBookingNotificationEmail({
      reservation: {
        ...paidGoTabBooking(),
        bookingType: "vip",
        resourceCode: "VIPL",
        resourceName: "VIP 2",
        guestName: "Derek <script>alert(1)</script>",
        priceCents: vipPackage.totalCents,
        vipAddon: encodeVipPackage(vipPackage),
      },
      appOrigin: "https://onparbookings.com",
    });

    expect(email.subject).toContain("New paid VIP booking: VIP 2");
    expect(email.text).toContain("New GoTab-paid VIP booking");
    expect(email.text).toContain("Wings x 2");
    expect(email.text).toContain("Staff dashboard: https://onparbookings.com/staff");
    expect(email.html).toContain("Derek &lt;script&gt;alert(1)&lt;/script&gt;");
    expect(email.html).not.toContain("<script>alert(1)</script>");
  });

  it("uses the production staff dashboard when fulfillment has no valid host", () => {
    const email = buildPaidBookingNotificationEmail({
      reservation: paidGoTabBooking(),
      appOrigin: "https://undefined",
    });

    expect(email.text).toContain(
      "Staff dashboard: https://onparbookings.com/staff",
    );
    expect(email.html).toContain(
      'href="https://onparbookings.com/staff"',
    );
    expect(email.html).not.toContain("https://undefined");
  });
});
