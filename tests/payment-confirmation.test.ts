import { describe, expect, it } from "vitest";
import { paymentConfirmationKind } from "@/lib/gotab/payment-confirmation";
import { encodePendingKioskExtension } from "@/lib/reservations/kiosk-extension-metadata";
import { encodePendingModification } from "@/lib/reservations/modification-metadata";
import { reservation } from "./support/reservation";

describe("payment confirmation destinations", () => {
  it("classifies every paid checkout path", () => {
    expect(paymentConfirmationKind(reservation())).toBe("karaoke");
    expect(
      paymentConfirmationKind(reservation({ bookingType: "vip" })),
    ).toBe("vip");
    expect(
      paymentConfirmationKind(
        reservation({
          notes: encodePendingKioskExtension({
            sourceReservationId: "source",
            sourceSessionId: "session",
            durationMinutes: 60,
          }),
        }),
      ),
    ).toBe("extension");
    expect(
      paymentConfirmationKind(
        reservation({
          notes: encodePendingModification({
            replacesReservationId: "previous",
            previousConfirmationCode: "P-1234567",
            additionalAmountCents: 2_000,
            modificationKind: "reservation_change",
          }),
        }),
      ),
    ).toBe("reservation-change");
    expect(
      paymentConfirmationKind(
        reservation({
          notes: encodePendingModification({
            replacesReservationId: "vip",
            previousConfirmationCode: "VIPL-1234567",
            additionalAmountCents: 2_000,
            modificationKind: "vip_addons",
            nextVipAddon: "vip-package:{}",
            nextTotalCents: 52_000,
          }),
        }),
      ),
    ).toBe("vip-addons");
  });
});
