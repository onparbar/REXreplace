import { afterEach, describe, expect, it, vi } from "vitest";
import { KARAOKE_DEFAULT_BOOKING_HOURS, RESOURCES, resourceByCode, staffBookingDurationRange } from "@/lib/constants";
import { bookingSavingsCents, displayBookingTotalCents, displayHourlyRateCents, displayPriceContext, staffBookingTotalCents } from "@/lib/pricing";
import { cloneVenuePricingConfig, DEFAULT_VENUE_PRICING, isLocalPartyPricingPreview, PARTY_ROOM_PREVIEW_PRICING, validateVenuePricingConfig } from "@/lib/pricing-config";
import { quotePartyRoomAddons, parsePartyRoomPackage, withPartyRoomPackage } from "@/lib/party-room-package";
import { partyRoomExtensionPrice } from "@/lib/booking/party-room-extension-price";
import { quoteCustomerReservationChange } from "@/lib/reservations/customer-modify";
import { completedModificationNote, encodePendingModification } from "@/lib/reservations/modification-metadata";
import { validateStaffWalkInInput } from "@/lib/booking/staff-walkin";
import { bookWithCheckout } from "@/lib/booking/checkout";
import { reservation } from "./support/reservation";

const preview = PARTY_ROOM_PREVIEW_PRICING;
afterEach(() => vi.unstubAllEnvs());

describe("Daniel's party room pricing", () => {
  for (const code of ["P", "RR", "OR", "DI", "GR"]) {
    const smaller = code === "P" || code === "RR";
    for (const [date, totals] of [
      ["2026-11-23", smaller ? [4500, 7000, 10200] : [4900, 7800, 9900]],
      ["2026-11-26", smaller ? [4500, 7000, 10200] : [4900, 7800, 9900]],
      ["2026-11-27", smaller ? [8900, 13800, 18500] : [9900, 15800, 19900]],
      ["2026-11-28", smaller ? [8900, 13800, 18500] : [9900, 15800, 19900]],
      ["2026-11-29", smaller ? [8900, 13800, 18500] : [9900, 15800, 19900]],
    ] as const) {
      it(`${code} uses the PDF totals for ${date}, including Sunday weekend rates`, () => {
        const room = resourceByCode(code)!;
        for (const hours of [1, 2, 3]) {
          expect(displayBookingTotalCents(room, date, hours, preview)).toBe(totals[hours - 1]);
          expect(staffBookingTotalCents(room, date, hours, preview)).toBe(totals[hours - 1]);
          expect(bookingSavingsCents(room, date, hours, preview)).toBe(totals[0] * hours - totals[hours - 1]);
        }
      });
    }
  }

  it("uses the Sunday policy for one-hour display prices and labels too", () => {
    expect(displayHourlyRateCents(resourceByCode("P")!, "2026-11-29", preview)).toBe(8900);
    expect(displayPriceContext(resourceByCode("P")!, "2026-11-29", preview)).toBe("Fri-Sun /hour");
    expect(displayPriceContext(resourceByCode("P")!, "2026-11-30", preview)).toBe("Mon-Thu /hour");
  });

  it("defaults to two hours, updates capacities, and limits new staff karaoke bookings to three hours", () => {
    expect(KARAOKE_DEFAULT_BOOKING_HOURS).toBe(2);
    expect(resourceByCode("RR")!.capacityMax).toBe(10);
    expect(resourceByCode("OR")!.capacityMax).toBe(16);
    for (const room of RESOURCES.filter(room => room.bookingType === "karaoke")) {
      expect(room.maxHours).toBe(3);
      expect(() => displayBookingTotalCents(room, "2026-11-27", 4, preview)).toThrow("3 hours");
      expect(() => validateStaffWalkInInput({ resourceCode: room.code, guestName: "Test Guest", partySize: 2, durationMinutes: 240, markPaid: true })).toThrow("3 hours");
    }
    expect(staffBookingDurationRange(resourceByCode("VIPL")!)).toEqual({ minHours: 2, maxHours: 6 });
    expect(preview.vip).toEqual(DEFAULT_VENUE_PRICING.vip);
  });

  it("supports custom staff minutes without reverting to hourly multiplication", () => {
    expect(displayBookingTotalCents(resourceByCode("P")!, "2026-11-23", 1.5, preview)).toBe(5750);
    expect(displayBookingTotalCents(resourceByCode("OR")!, "2026-11-23", 2.5, preview)).toBe(8850);
  });

  it("clones and validates duration totals without losing fields or mutating the source", () => {
    const config = cloneVenuePricingConfig(preview);
    expect(validateVenuePricingConfig(config)).toEqual(preview);
    config.karaoke.P.weekdayTotalsCents![1] = 7500;
    expect(preview.karaoke.P.weekdayTotalsCents![1]).toBe(7000);
    config.karaoke.P.weekdayTotalsCents = [4500, 6000, 5500];
    expect(() => validateVenuePricingConfig(config)).toThrow("must not decrease");
  });

  it("offers the approved $29 bowling pin and rejects the removed dessert extra", () => {
    expect(preview.partyRoomExtras?.bowlingPinCents).toBe(2900);
    expect(quotePartyRoomAddons({}, preview).totalCents).toBe(0);
    expect(quotePartyRoomAddons({ bowlingPin: true }, preview)).toMatchObject({ subtotalCents: 2900, taxCents: 196, totalCents: 3096 });
    expect(() => quotePartyRoomAddons({ dessert: true } as never, preview)).toThrow("valid party room extras");
  });

  it("only enables preview in development and stops before creating a booking or payment", async () => {
    vi.stubEnv("NEXT_PUBLIC_PARTY_ROOM_PRICING_PREVIEW", "1");
    vi.stubEnv("NODE_ENV", "production");
    expect(isLocalPartyPricingPreview()).toBe(false);
    vi.stubEnv("NODE_ENV", "development");
    expect(isLocalPartyPricingPreview()).toBe(true);
    await expect(bookWithCheckout({ resourceCode: "P", guestName: "Test Guest", guestEmail: "test@example.com", guestPhone: "+19375550123", partySize: 2, startsAt: "2026-11-30T23:00:00Z", durationMinutes: 120 })).rejects.toThrow("No payment link or reservation has been created");
  });

  it("rejects new four-hour public checkouts before provider calls", async () => {
    await expect(bookWithCheckout({ resourceCode: "P", guestName: "Test Guest", guestEmail: "test@example.com", guestPhone: "+19375550200", partySize: 2, startsAt: "2026-11-30T18:00:00Z", durationMinutes: 240 })).rejects.toThrow("between 1 and 3 hours");
  });
});

describe("party room extensions and modifications", () => {
  it("charges the package difference for one-to-two and two-to-three hours", () => {
    const source = reservation({ resourceCode: "OR", startsAt: "2026-11-23T23:00:00Z", durationMinutes: 60, priceCents: 4900 });
    expect(partyRoomExtensionPrice(source, 60, preview)).toBe(2900);
    expect(partyRoomExtensionPrice({ ...source, durationMinutes: 120, priceCents: 7800 }, 60, preview)).toBe(2100);
    expect(() => partyRoomExtensionPrice({ ...source, durationMinutes: 180, priceCents: 9900 }, 60, preview)).toThrow("3-hour maximum");
    expect(() => partyRoomExtensionPrice(source, 180, preview)).toThrow("3-hour maximum");
    expect(() => partyRoomExtensionPrice({ ...source, priceCents: 9900 }, 60, preview)).toThrow("no new payment is needed");
  });

  it("uses the original operating date even when a weekend session crosses midnight", () => {
    const source = reservation({ resourceCode: "P", startsAt: "2026-11-30T03:00:00Z", durationMinutes: 60, priceCents: 8900 });
    expect(partyRoomExtensionPrice(source, 60, preview)).toBe(4900);
  });

  it("charges weekday-to-Sunday changes correctly and never refunds a downgrade", () => {
    const source = reservation({ resourceCode: "P", durationMinutes: 120, priceCents: 7000 });
    expect(quoteCustomerReservationChange(source, "P", "2026-11-29T23:00:00Z", 120, preview).additionalAmountCents).toBe(6800);
    expect(quoteCustomerReservationChange({ ...source, priceCents: 13800 }, "P", "2026-11-30T23:00:00Z", 120, preview).additionalAmountCents).toBe(0);
  });

  it("prices optional extras on the server and preserves them across replacement bookings", () => {
    const config = cloneVenuePricingConfig(preview);
    config.partyRoomExtras = { bowlingPinCents: 2900, salesTaxBasisPoints: 675 };
    const extras = quotePartyRoomAddons({ bowlingPin: true }, config);
    expect(extras).toMatchObject({ subtotalCents: 2900, taxCents: 196, totalCents: 3096 });
    const notes = withPartyRoomPackage("BOOKING_ORIGIN:checkin_kiosk", extras);
    const pending = encodePendingModification({ replacesReservationId: "old", previousConfirmationCode: "P-OLD", previousNotes: notes, additionalAmountCents: 6800 });
    expect(parsePartyRoomPackage(pending)).toEqual(extras);
    expect(parsePartyRoomPackage(completedModificationNote("old", pending))).toEqual(extras);
    const source = reservation({ resourceCode: "P", startsAt: "2026-11-23T23:00:00Z", durationMinutes: 120, priceCents: 7000 + extras.totalCents, notes });
    expect(partyRoomExtensionPrice(source, 60, config)).toBe(3200);
    expect(quoteCustomerReservationChange(source, "P", "2026-11-29T23:00:00Z", 120, config).additionalAmountCents).toBe(6800);
    expect(() => quotePartyRoomAddons({ bowlingPin: true, price: 1 } as never, config)).toThrow("valid party room extras");
    expect(() => quotePartyRoomAddons({ bowlingPin: -1 } as never, config)).toThrow("valid party room extras");
  });
});
