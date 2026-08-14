import { afterEach, describe, expect, it, vi } from "vitest";
import { buildReservationModifyUrl } from "@/lib/reservations/customer-links";
import { reservation } from "./support/reservation";

describe("customer reservation links", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("pins signed modification links to the production booking domain", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://onparbookings.com/");
    const url = new URL(
      buildReservationModifyUrl(
        reservation({
          id: "reservation-id",
          reservationToken: "private-token",
        }),
        "https://temporary-worker.example",
      )!,
    );

    expect(url.origin).toBe("https://onparbookings.com");
    expect(url.pathname).toBe("/modify");
    expect(url.searchParams.get("id")).toBe("reservation-id");
    expect(url.searchParams.get("token")).toBe("private-token");
  });
});
