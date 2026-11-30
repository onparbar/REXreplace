import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  guessResourceCodeFromTab,
  matchTabToReservation,
} from "@/lib/gotab/match";
import { verifyGoTabWebhookSignature } from "@/lib/gotab/webhook";
import { tabSatisfiesReservationPayment } from "@/lib/gotab/sync";
import {
  checkoutAmountFromSyncStatus,
  checkoutDeadlineFromSyncStatus,
  checkoutStateFromSyncStatus,
  checkoutSyncStatus,
} from "@/lib/gotab/checkout-state";
import { reservation } from "./support/reservation";
import {
  bookingCheckoutChargeCents,
  checkoutChargeCents,
} from "@/lib/booking/checkout";

const savedEnv = { ...process.env };
afterEach(() => {
  vi.unstubAllEnvs();
  process.env = { ...savedEnv };
});

describe("GoTab matching", () => {
  beforeEach(() => {
    process.env.LOCATION_UUID = "location";
    process.env.API_ACCESS_ID = "id";
    process.env.API_ACCESS_SECRET = "secret";
  });
  it("does not mistake an ordinary letter p for the Prime room", () => {
    expect(
      guessResourceCodeFromTab(
        { name: "Happy birthday party", itemsList: [{ name: "Deposit" }] },
        {},
      ),
    ).toBeNull();
    expect(guessResourceCodeFromTab({ name: "Room P" }, {})).toBe("P");
    expect(guessResourceCodeFromTab({ name: "The Prime" }, {})).toBe("P");
  });

  it("prefers an existing tab UUID and exact confirmation metadata", () => {
    const ocean = reservation({
      id: "ocean",
      resourceCode: "OR",
      resourceName: "The Ocean Room",
      confirmationCode: "OR-7654321",
      gotabTabUuid: "tab-ocean",
    });
    expect(
      matchTabToReservation({ tabUuid: "tab-ocean", name: "Anything" }, [ocean], {}),
    ).toMatchObject({ reservationId: "ocean", reason: "linked_tab_uuid" });
    expect(
      matchTabToReservation(
        {
          name: "Checkout",
          itemsList: [
            {
              name: "Deposit",
              notes: { onpar_reservations: { reservation_token: "OR-7654321" } },
            },
          ],
        },
        [ocean],
        {},
      ),
    ).toMatchObject({ reservationId: "ocean", reason: "reservation_token_in_notes" });
  });

  it("refuses ambiguous short guest-name fallback matches", () => {
    const shortName = reservation({ guestName: "d", resourceCode: "OR" });
    expect(
      matchTabToReservation(
        { name: "Open tab", itemsList: [{ name: "The Ocean Room" }] },
        [shortName],
        {},
      ).reservationId,
    ).toBeNull();
  });

  it("never associates a tab by guest name and room, even for a single candidate", () => {
    expect(matchTabToReservation({ tabUuid: "unrelated", name: "Test Guest · Disco Inferno" }, [reservation()], {}).reservationId).toBeNull();
  });

  it("uses the original checkout even if an old sync overwrote the mutable tab link", () => {
    const original = reservation({ gotabTabUuid: "someone-elses-paid-tab", gotabDepositTabUuid: "own-checkout" });
    expect(matchTabToReservation({ tabUuid: "someone-elses-paid-tab", name: original.confirmationCode }, [original], {}).reservationId).toBeNull();
    expect(matchTabToReservation({ tabUuid: "own-checkout" }, [original], {}).reservationId).toBe(original.id);
    expect(tabSatisfiesReservationPayment(original, { tabUuid: "someone-elses-paid-tab", status: "CLOSED", total: original.priceCents })).toBe(false);
  });

  it("fails closed on reused IDs and ambiguous confirmation metadata", () => {
    const first = reservation({ id: "first", gotabTabUuid: "shared" });
    const second = reservation({ id: "second", confirmationCode: "DI-7654321", gotabTabUuid: "shared" });
    expect(matchTabToReservation({ tabUuid: "shared" }, [first, second], {}).reason).toBe("ambiguous_linked_tab");
    const unlinked = [first, second].map(r => ({ ...r, gotabTabUuid: null }));
    expect(matchTabToReservation({ tabUuid: "new-tab", name: `${first.confirmationCode} ${second.confirmationCode}` }, unlinked, {}).reason).toBe("ambiguous_confirmation");
  });
});

describe("GoTab webhook signatures", () => {
  it("fails closed without a webhook secret", () => {
    process.env.LOCATION_UUID = "location";
    process.env.API_ACCESS_ID = "id";
    process.env.API_ACCESS_SECRET = "secret";
    delete process.env.GOTAB_WEBHOOK_SECRET;
    delete process.env.GO_TAB_WEBHOOK_SECRET;
    expect(verifyGoTabWebhookSignature("{}", null)).toBe(false);
  });

  it("accepts only the matching HMAC", () => {
    process.env.LOCATION_UUID = "location";
    process.env.API_ACCESS_ID = "id";
    process.env.API_ACCESS_SECRET = "secret";
    process.env.GOTAB_WEBHOOK_SECRET = "webhook-secret";
    const body = '{"type":"CLOSE_TAB"}';
    const signature = createHmac("sha256", "webhook-secret")
      .update(body)
      .digest("hex");
    expect(verifyGoTabWebhookSignature(body, signature)).toBe(true);
    expect(verifyGoTabWebhookSignature(`${body} `, signature)).toBe(false);
  });
});

describe("GoTab payment reconciliation", () => {
  beforeEach(() => {
    delete process.env.BOOKING_TEST_AMOUNT_CENTS;
  });

  it("does not treat a closed tab as paid without a successful payment", () => {
    expect(
      tabSatisfiesReservationPayment(reservation(), {
        status: "CLOSED",
        paymentsList: [],
      }),
    ).toBe(false);
  });

  it("requires the full amount for regular and incremental payments", () => {
    const booking = reservation({ priceCents: 7_900 });
    expect(
      tabSatisfiesReservationPayment(booking, {
        paymentsList: [{ totalAmount: 7_899 }],
      }),
    ).toBe(false);
    expect(
      tabSatisfiesReservationPayment(booking, {
        paymentsList: [{ totalAmount: 7_900 }],
      }),
    ).toBe(true);
  });

  it("always charges production totals even if an obsolete test variable exists", () => {
    process.env.BOOKING_TEST_AMOUNT_CENTS = "100";
    expect(checkoutChargeCents(7_900)).toBe(7_900);
    expect(
      bookingCheckoutChargeCents(reservation({ priceCents: 15_800 })),
    ).toBe(15_800);
  });

  it("records the exact checkout charge independently of runtime config", () => {
    const status = checkoutSyncStatus("checkout_created", 100, 123_456_789);
    expect(checkoutAmountFromSyncStatus(status)).toBe(100);
    expect(checkoutDeadlineFromSyncStatus(status)).toBe(123_456_789);
    expect(checkoutStateFromSyncStatus(status)).toBe("checkout_created");
  });

  it("accepts a closed GoTab Lite tab only when its total covers that checkout", () => {
    const booking = reservation({
      gotabTabUuid: "tab-paid",
      gotabSyncStatus: checkoutSyncStatus("checkout_created", 100),
    });
    expect(
      tabSatisfiesReservationPayment(booking, {
        tabUuid: "tab-paid",
        status: "CLOSED",
        total: 100,
        paymentsList: [],
      }),
    ).toBe(true);
    expect(
      tabSatisfiesReservationPayment(booking, {
        tabUuid: "tab-paid",
        status: "CLOSED",
        total: 99,
        paymentsList: [],
      }),
    ).toBe(false);
    expect(
      tabSatisfiesReservationPayment(booking, {
        tabUuid: "different-tab",
        status: "CLOSED",
        total: 100,
        paymentsList: [],
      }),
    ).toBe(false);
  });
});
