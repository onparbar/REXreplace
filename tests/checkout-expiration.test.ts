import { describe, expect, it } from "vitest";
import {
  checkoutDeadlineMs,
  checkoutIsAwaitingPayment,
  checkoutIsExpired,
  expirationClaimUpdate,
} from "@/lib/booking/checkout-expiration";
import { checkoutSyncStatus } from "@/lib/gotab/checkout-state";
import { encodePendingModification } from "@/lib/reservations/modification-metadata";
import { encodePendingKioskExtension } from "@/lib/reservations/kiosk-extension-metadata";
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

  it.each([
    [
      "initial karaoke",
      reservation({
        paymentStatus: "pending",
        status: "pending_payment",
      }),
    ],
    [
      "initial VIP",
      reservation({
        bookingType: "vip",
        paymentStatus: "pending",
        status: "pending_payment",
      }),
    ],
    [
      "karaoke reservation change",
      reservation({
        paymentStatus: "pending",
        status: "pending_payment",
        notes: encodePendingModification({
          replacesReservationId: "original",
          previousConfirmationCode: "OR-1234567",
          additionalAmountCents: 4_000,
          modificationKind: "reservation_change",
        }),
      }),
    ],
    [
      "kiosk extension",
      reservation({
        paymentStatus: "pending",
        status: "pending_payment",
        notes: encodePendingKioskExtension({
          sourceReservationId: "original",
          sourceSessionId: "session",
          durationMinutes: 60,
        }),
      }),
    ],
  ])("treats %s checkout as awaiting payment", (_label, pending) => {
    expect(checkoutIsAwaitingPayment(pending)).toBe(true);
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

  it("cancels an expired unpaid booking or extension", () => {
    const pending = reservation({
      paymentStatus: "pending",
      status: "pending_payment",
    });
    expect(expirationClaimUpdate(pending, new Date(30_000))).toEqual({
      status: "cancelled",
      gotab_sync_status: "checkout_expiring",
      gotab_last_sync_at: new Date(30_000).toISOString(),
    });
  });

  it("rolls an expired VIP add-on back without cancelling the paid booking", () => {
    const pending = reservation({
      bookingType: "vip",
      paymentStatus: "paid",
      status: "confirmed",
      notes: encodePendingModification({
        replacesReservationId: "vip",
        previousConfirmationCode: "VIPL-1234567",
        previousNotes: "Original VIP notes",
        additionalAmountCents: 10_000,
        modificationKind: "vip_addons",
        nextVipAddon: "vip-package:{}",
        nextTotalCents: 60_000,
      }),
    });
    expect(expirationClaimUpdate(pending, new Date(30_000))).toEqual({
      notes: "Original VIP notes",
      gotab_sync_status: "checkout_expiring",
      gotab_last_sync_at: new Date(30_000).toISOString(),
    });
  });
});
