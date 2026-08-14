import { describe, expect, it } from "vitest";
import {
  checkoutDeadlineMs,
  checkoutIsAwaitingPayment,
  checkoutIsExpired,
} from "@/lib/booking/checkout-expiration";
import { checkoutSyncStatus } from "@/lib/gotab/checkout-state";
import { encodePendingModification } from "@/lib/reservations/modification-metadata";
import { reservation } from "./support/reservation";

describe("checkout expiration", () => {
  it("uses the durable checkout deadline instead of runtime age", () => {
    const pending = reservation({
      paymentStatus: "pending",
      status: "pending_payment",
      gotabSyncStatus: checkoutSyncStatus("checkout_created", 100, 20_000),
    });
    expect(checkoutDeadlineMs(pending)).toBe(20_000);
    expect(checkoutIsAwaitingPayment(pending)).toBe(true);
    expect(checkoutIsExpired(pending, new Date(19_999))).toBe(false);
    expect(checkoutIsExpired(pending, new Date(20_000))).toBe(true);
  });

  it("treats an in-progress VIP add-on as awaiting payment", () => {
    const pending = reservation({
      bookingType: "vip",
      paymentStatus: "paid",
      status: "confirmed",
      notes: encodePendingModification({
        replacesReservationId: "vip",
        previousConfirmationCode: "VIPL-1234567",
        additionalAmountCents: 10_000,
        modificationKind: "vip_addons",
        nextVipAddon: "vip-package:{}",
        nextTotalCents: 60_000,
      }),
    });
    expect(checkoutIsAwaitingPayment(pending)).toBe(true);
  });
});
