import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildGoTabLiteCheckoutUrl,
  buildProtectedCheckoutUrl,
} from "@/lib/gotab/checkout-url";
import { encodePendingModification } from "@/lib/reservations/modification-metadata";
import { reservation } from "./support/reservation";

describe("GoTab checkout return", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("uses lite mode and a token-bound server return", () => {
    const booking = reservation({
      id: "reservation-id",
      reservationToken: "private-token",
      guestPhone: "+13309906663",
    });
    const result = new URL(
      buildGoTabLiteCheckoutUrl(
        "https://gotab.io/pay/tab-id",
        booking,
        booking.guestPhone,
        "https://booking.example",
      ),
    );
    expect(result.searchParams.get("mode")).toBe("lite");
    expect(result.searchParams.get("phone")).toBe("3309906663");
    const redirect = new URL(result.searchParams.get("redirect")!);
    expect(redirect.pathname).toBe("/api/gotab/return");
    expect(redirect.searchParams.get("id")).toBe("reservation-id");
    expect(redirect.searchParams.get("token")).toBe("private-token");
  });

  it("returns paid VIP additions to the original signed package page", () => {
    const booking = reservation({
      id: "pending-addons",
      bookingType: "vip",
      resourceCode: "VIPL",
      reservationToken: "pending-token",
      notes: encodePendingModification({
        replacesReservationId: "original-vip",
        previousConfirmationCode: "VIPL-1234567",
        previousReservationToken: "original-token",
        additionalAmountCents: 15_210,
        modificationKind: "vip_addons",
        nextVipAddon: "vip-package:{}",
        nextTotalCents: 78_585,
      }),
    });
    const result = new URL(
      buildGoTabLiteCheckoutUrl(
        "https://gotab.io/pay/tab-id",
        booking,
        booking.guestPhone,
        "https://booking.example",
      ),
    );
    const redirect = new URL(result.searchParams.get("redirect")!);
    expect(redirect.searchParams.get("id")).toBe("pending-addons");
    expect(redirect.searchParams.get("returnTo")).toBe("vip-addons");
    expect(redirect.searchParams.get("returnId")).toBe("original-vip");
    expect(redirect.searchParams.get("returnToken")).toBe("original-token");
  });

  it("pins production payment returns to the configured booking domain", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://onparbookings.com/");
    const booking = reservation({
      id: "production-reservation",
      reservationToken: "production-token",
    });
    const result = new URL(
      buildGoTabLiteCheckoutUrl(
        "https://gotab.io/pay/tab-id",
        booking,
        booking.guestPhone,
        "https://temporary-worker.example",
      ),
    );
    const redirect = new URL(result.searchParams.get("redirect")!);

    expect(redirect.origin).toBe("https://onparbookings.com");
    expect(redirect.pathname).toBe("/api/gotab/return");
  });

  it("routes guest payment links through the ten-minute booking gate", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://onparbookings.com/");
    const result = new URL(
      buildProtectedCheckoutUrl(
        reservation({
          id: "protected-reservation",
          reservationToken: "private-token",
        }),
      )!,
    );
    expect(result.origin).toBe("https://onparbookings.com");
    expect(result.pathname).toBe("/api/gotab/checkout");
    expect(result.searchParams.get("id")).toBe("protected-reservation");
    expect(result.searchParams.get("token")).toBe("private-token");
  });
});
