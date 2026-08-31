import { describe, expect, it } from "vitest";
import { quoteCustomerReservationChange } from "@/lib/reservations/customer-modify";
import { venueDateTimeToUtc } from "@/lib/venue-time";
import { reservation } from "./support/reservation";

describe("customer modification pricing", () => {
  it("does not refund a cheaper room and keeps the paid amount as the floor", () => {
    const fridayStart = venueDateTimeToUtc("2026-09-04", 19).toISOString();
    const original = reservation({
      resourceCode: "DI",
      resourceName: "Disco Inferno",
      partySize: 8,
      startsAt: fridayStart,
      durationMinutes: 60,
      priceCents: 7_900,
    });

    const downgrade = quoteCustomerReservationChange(
      original,
      "OR",
      fridayStart,
      60,
    );
    expect(downgrade).toMatchObject({
      previousTotalCents: 7_900,
      nextTotalCents: 6_900,
      additionalAmountCents: 0,
      paymentRequired: false,
    });

    const afterDowngrade = {
      ...original,
      resourceCode: "OR",
      resourceName: "The Ocean Room",
      priceCents: downgrade.previousTotalCents,
    };
    const returnToDisco = quoteCustomerReservationChange(
      afterDowngrade,
      "DI",
      fridayStart,
      60,
    );
    expect(returnToDisco).toMatchObject({
      previousTotalCents: 7_900,
      nextTotalCents: 7_900,
      additionalAmountCents: 0,
      paymentRequired: false,
    });
  });

  it("charges only the positive Friday/Saturday upgrade difference", () => {
    const fridayStart = venueDateTimeToUtc("2026-09-04", 19).toISOString();
    const prime = reservation({
      resourceCode: "P",
      resourceName: "The Prime",
      partySize: 8,
      startsAt: fridayStart,
      durationMinutes: 60,
      priceCents: 6_900,
    });

    expect(
      quoteCustomerReservationChange(
        prime,
        "DI",
        fridayStart,
        60,
      ),
    ).toMatchObject({
      previousTotalCents: 6_900,
      nextTotalCents: 7_900,
      additionalAmountCents: 1_000,
      paymentRequired: true,
    });
  });

  it("reprices the same room across weekday and weekend dates without refunds", () => {
    const mondayStart = venueDateTimeToUtc("2026-09-07", 19).toISOString();
    const fridayStart = venueDateTimeToUtc("2026-09-11", 19).toISOString();
    const weekdayPrime = reservation({
      resourceCode: "P",
      resourceName: "The Prime",
      startsAt: mondayStart,
      durationMinutes: 60,
      priceCents: 3_500,
    });
    expect(
      quoteCustomerReservationChange(
        weekdayPrime,
        "P",
        fridayStart,
        60,
      ),
    ).toMatchObject({
      previousTotalCents: 3_500,
      nextTotalCents: 6_900,
      additionalAmountCents: 3_400,
      paymentRequired: true,
    });

    const weekendPrime = {
      ...weekdayPrime,
      startsAt: fridayStart,
      priceCents: 6_900,
    };
    expect(
      quoteCustomerReservationChange(
        weekendPrime,
        "P",
        mondayStart,
        60,
      ),
    ).toMatchObject({
      previousTotalCents: 6_900,
      nextTotalCents: 3_500,
      additionalAmountCents: 0,
      paymentRequired: false,
    });
  });
});
