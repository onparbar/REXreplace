import { describe, expect, it } from "vitest";
import { buildGoTabLiteCheckoutUrl } from "@/lib/gotab/checkout-url";
import { reservation } from "./support/reservation";

describe("GoTab checkout return", () => {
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
});
