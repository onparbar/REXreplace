import { describe, expect, it } from "vitest";
import { resourceByCode } from "@/lib/constants";
import {
  displayBookingTotalCents,
  displayHourlyRateCents,
  staffBookingTotalCents,
} from "@/lib/pricing";
import {
  cloneVenuePricingConfig,
  DEFAULT_VENUE_PRICING,
  validateVenuePricingConfig,
} from "@/lib/pricing-config";
import {
  buildVipPackage,
  vipCatalogFromVenuePricing,
} from "@/lib/vip-package";

describe("venue pricing configuration", () => {
  it("uses saved weekday and weekend rates for room quotes", () => {
    const pricing = cloneVenuePricingConfig(DEFAULT_VENUE_PRICING);
    pricing.karaoke.P.weekdayHourlyCents = 4_100;
    pricing.karaoke.P.weekendHourlyCents = 8_300;
    const prime = resourceByCode("P")!;

    expect(displayHourlyRateCents(prime, "2026-09-17", pricing)).toBe(4_100);
    expect(displayHourlyRateCents(prime, "2026-09-18", pricing)).toBe(8_300);
    expect(displayBookingTotalCents(prime, "2026-09-18", 3, pricing)).toBe(
      24_900,
    );
  });

  it("uses the configured VIP minimum for staff-created paid blocks", () => {
    const pricing = cloneVenuePricingConfig(DEFAULT_VENUE_PRICING);
    pricing.vip.minimumSpendCents = 62_500;
    const vip = resourceByCode("VIPL")!;

    expect(staffBookingTotalCents(vip, "2026-09-18", 6, pricing)).toBe(
      62_500,
    );
  });

  it("uses configured item prices, tax, and gratuity in the final VIP total", () => {
    const pricing = cloneVenuePricingConfig(DEFAULT_VENUE_PRICING);
    pricing.vip.minimumSpendCents = 10_000;
    pricing.vip.salesTaxBasisPoints = 700;
    pricing.vip.gratuityBasisPoints = 1_800;
    pricing.vip.platters[0].unitPriceCents = 10_000;
    const catalog = vipCatalogFromVenuePricing(pricing, "test-revision");

    const vipPackage = buildVipPackage(
      {
        foodItems: [{ code: pricing.vip.platters[0].code, quantity: 1 }],
        dessertQuantity: 0,
        miniGolfQuantity: 0,
        drinkCardCents: 0,
      },
      catalog,
    );

    expect(vipPackage.spendSubtotalCents).toBe(10_000);
    expect(vipPackage.salesTaxCents).toBe(700);
    expect(vipPackage.gratuityCents).toBe(1_800);
    expect(vipPackage.totalCents).toBe(12_500);
    expect(vipPackage.salesTaxBasisPoints).toBe(700);
    expect(vipPackage.gratuityBasisPoints).toBe(1_800);
  });

  it("rejects incomplete or unsafe pricing revisions", () => {
    const pricing = cloneVenuePricingConfig(DEFAULT_VENUE_PRICING);
    pricing.karaoke.DI.weekendHourlyCents = -1;
    expect(() => validateVenuePricingConfig(pricing)).toThrow(
      "DI Friday-Saturday hourly price",
    );
  });
});
