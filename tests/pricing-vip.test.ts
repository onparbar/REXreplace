import { describe, expect, it } from "vitest";
import { resourceByCode } from "@/lib/constants";
import {
  displayBookingTotalCents,
  displayHourlyRateCents,
  isWeekendRateDate,
  modificationPriceQuote,
} from "@/lib/pricing";
import {
  buildVipPackage,
  buildVipPackageIncrease,
  EVENT_HOST_VIP_CATALOG_SNAPSHOT,
  vipPackageToRequest,
  VipPackageValidationError,
} from "@/lib/vip-package";

describe("karaoke and VIP pricing", () => {
  it("switches Friday and Saturday karaoke rates by operating date", () => {
    const disco = resourceByCode("DI")!;
    expect(isWeekendRateDate("2026-08-14")).toBe(true);
    expect(isWeekendRateDate("2026-08-16")).toBe(false);
    expect(displayBookingTotalCents(disco, "2026-08-14", 2)).toBe(15_800);
    expect(displayBookingTotalCents(disco, "2026-08-16", 2)).toBe(7_800);
  });

  it("uses the full production rate matrix for every karaoke room", () => {
    const rates = {
      DI: { weekday: 3_900, weekend: 7_900 },
      GR: { weekday: 3_900, weekend: 7_900 },
      OR: { weekday: 3_500, weekend: 6_900 },
      P: { weekday: 3_500, weekend: 6_900 },
      RR: { weekday: 3_500, weekend: 6_900 },
    } as const;

    for (const [code, expected] of Object.entries(rates)) {
      const resource = resourceByCode(code)!;
      expect(displayHourlyRateCents(resource, "2026-08-13")).toBe(
        expected.weekday,
      );
      expect(displayHourlyRateCents(resource, "2026-08-14")).toBe(
        expected.weekend,
      );
      expect(displayHourlyRateCents(resource, "2026-08-15")).toBe(
        expected.weekend,
      );
      expect(displayHourlyRateCents(resource, "2026-08-16")).toBe(
        expected.weekday,
      );
    }
  });

  it("charges only upgrades and retains the paid amount after a downgrade", () => {
    expect(modificationPriceQuote(7_900, 6_900)).toEqual({
      previousPaidCents: 7_900,
      nextRetailCents: 6_900,
      additionalAmountCents: 0,
      retainedPaidCents: 7_900,
    });
    expect(modificationPriceQuote(6_900, 7_900)).toEqual({
      previousPaidCents: 6_900,
      nextRetailCents: 7_900,
      additionalAmountCents: 1_000,
      retainedPaidCents: 7_900,
    });
  });

  it("allows two identical platter choices and computes fees above the minimum", () => {
    const vip = buildVipPackage(
      {
        platterOneCode: "wings",
        platterOneQuantity: 2,
        platterTwoCode: "wings",
        platterTwoQuantity: 2,
        dessertQuantity: 0,
        miniGolfQuantity: 0,
        drinkCardCents: 5_000,
      },
      EVENT_HOST_VIP_CATALOG_SNAPSHOT,
    );
    expect(vip.spendSubtotalCents).toBe(53_000);
    expect(vip.salesTaxCents).toBe(3_578);
    expect(vip.gratuityCents).toBe(10_600);
    expect(vip.totalCents).toBe(67_178);
  });

  it("supports a flexible food list and keeps each quantity in the final package", () => {
    const vip = buildVipPackage(
      {
        foodItems: [
          { code: "wings", quantity: 1 },
          { code: "fry-platters", quantity: 2 },
          { code: "tater-kegs", quantity: 1 },
        ],
        dessertQuantity: 0,
        miniGolfQuantity: 16,
        drinkCardCents: 10_000,
      },
      EVENT_HOST_VIP_CATALOG_SNAPSHOT,
    );

    expect(vip.items.filter((item) => item.category === "platter")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "wings", quantity: 1 }),
        expect.objectContaining({ code: "fry-platters", quantity: 2 }),
        expect.objectContaining({ code: "tater-kegs", quantity: 1 }),
      ]),
    );
    expect(vip.spendSubtotalCents).toBe(63_400);
    expect(vip.salesTaxCents).toBe(3_308);
    expect(vip.gratuityCents).toBe(12_680);
    expect(vip.totalCents).toBe(79_388);

    const changedQuantities = buildVipPackage(
      {
        foodItems: [
          { code: "wings", quantity: 2 },
          { code: "fry-platters", quantity: 2 },
          { code: "tater-kegs", quantity: 1 },
        ],
        dessertQuantity: 1,
        miniGolfQuantity: 16,
        drinkCardCents: 15_000,
      },
      EVENT_HOST_VIP_CATALOG_SNAPSHOT,
    );

    expect(changedQuantities.totalCents).toBe(116_145);
    expect(changedQuantities.totalCents).not.toBe(vip.totalCents);
  });

  it("allows the minimum spend to be reached without food platters", () => {
    const vip = buildVipPackage(
      {
        foodItems: [],
        dessertQuantity: 0,
        miniGolfQuantity: 0,
        drinkCardCents: 50_000,
      },
      EVENT_HOST_VIP_CATALOG_SNAPSHOT,
    );

    expect(vip.items).toEqual([
      expect.objectContaining({
        code: "prepaid-drink-card",
        quantity: 10,
        totalCents: 50_000,
      }),
    ]);
    expect(vip.spendSubtotalCents).toBe(50_000);
    expect(vip.totalCents).toBe(63_375);
  });

  it("rejects minimum spend, drink-card, and mini-golf bypasses", () => {
    const base = {
      foodItems: [{ code: "wings", quantity: 2 }],
      dessertQuantity: 0,
      miniGolfQuantity: 0,
      drinkCardCents: 0,
    };
    expect(() => buildVipPackage(base, EVENT_HOST_VIP_CATALOG_SNAPSHOT)).toThrow(
      VipPackageValidationError,
    );
    expect(() =>
      buildVipPackage(
        { ...base, drinkCardCents: 51_000 },
        EVENT_HOST_VIP_CATALOG_SNAPSHOT,
      ),
    ).toThrow("$50 increments");
    expect(() =>
      buildVipPackage(
        { ...base, miniGolfQuantity: 15, drinkCardCents: 50_000 },
        EVENT_HOST_VIP_CATALOG_SNAPSHOT,
      ),
    ).toThrow("16-pass bundle");
    expect(() =>
      buildVipPackage(
        {
          ...base,
          foodItems: [{ code: "wings", quantity: -1 }],
          drinkCardCents: 50_000,
        },
        EVENT_HOST_VIP_CATALOG_SNAPSHOT,
      ),
    ).toThrow(VipPackageValidationError);
    expect(() =>
      buildVipPackage(
        {
          ...base,
          foodItems: [{ code: "veggie-tray", quantity: 1 }],
          drinkCardCents: 50_000,
        },
        EVENT_HOST_VIP_CATALOG_SNAPSHOT,
      ),
    ).toThrow("Unknown food platter choice");
  });

  it("charges only for VIP additions and does not reprice existing items", () => {
    const current = buildVipPackage(
      {
        foodItems: [],
        dessertQuantity: 0,
        miniGolfQuantity: 0,
        drinkCardCents: 50_000,
      },
      EVENT_HOST_VIP_CATALOG_SNAPSHOT,
    );
    const changedCatalog = {
      ...EVENT_HOST_VIP_CATALOG_SNAPSHOT,
      updatedAt: "2026-08-13T12:00:00.000Z",
      platters: EVENT_HOST_VIP_CATALOG_SNAPSHOT.platters.map((item) =>
        item.code === "wings" ? { ...item, unitPriceCents: 13_000 } : item,
      ),
    };
    const request = vipPackageToRequest(current);
    request.foodItems = [{ code: "wings", quantity: 1 }];

    const increase = buildVipPackageIncrease(current, request, changedCatalog);

    expect(increase.addedItems).toEqual([
      expect.objectContaining({
        code: "wings",
        quantity: 1,
        totalCents: 13_000,
      }),
    ]);
    expect(increase.addedSpendCents).toBe(13_000);
    expect(increase.addedSalesTaxCents).toBe(878);
    expect(increase.addedGratuityCents).toBe(2_600);
    expect(increase.additionalAmountCents).toBe(16_478);
    expect(increase.package.totalCents).toBe(current.totalCents + 16_478);
    expect(
      increase.package.items.find((item) => item.category === "drink_card")
        ?.totalCents,
    ).toBe(50_000);
  });

  it("rejects removing, reducing, or submitting no VIP additions", () => {
    const current = buildVipPackage(
      {
        foodItems: [{ code: "wings", quantity: 1 }],
        dessertQuantity: 0,
        miniGolfQuantity: 0,
        drinkCardCents: 40_000,
      },
      EVENT_HOST_VIP_CATALOG_SNAPSHOT,
    );

    expect(() =>
      buildVipPackageIncrease(
        current,
        {
          ...vipPackageToRequest(current),
          foodItems: [],
        },
        EVENT_HOST_VIP_CATALOG_SNAPSHOT,
      ),
    ).toThrow("cannot be reduced");
    expect(() =>
      buildVipPackageIncrease(
        current,
        vipPackageToRequest(current),
        EVENT_HOST_VIP_CATALOG_SNAPSHOT,
      ),
    ).toThrow("Add at least one");
  });

  it("preserves a paid historical platter but does not allow adding more of it", () => {
    const current = buildVipPackage(
      {
        foodItems: [{ code: "wings", quantity: 1 }],
        dessertQuantity: 0,
        miniGolfQuantity: 0,
        drinkCardCents: 40_000,
      },
      EVENT_HOST_VIP_CATALOG_SNAPSHOT,
    );
    const withoutWings = {
      ...EVENT_HOST_VIP_CATALOG_SNAPSHOT,
      platters: EVENT_HOST_VIP_CATALOG_SNAPSHOT.platters.filter(
        (item) => item.code !== "wings",
      ),
    };
    const request = vipPackageToRequest(current);
    request.foodItems = [{ code: "wings", quantity: 2 }];

    expect(() => buildVipPackageIncrease(current, request, withoutWings)).toThrow(
      "Wings is no longer available to add",
    );
  });
});
