import { describe, expect, it } from "vitest";
import { resourceByCode } from "@/lib/constants";
import {
  displayBookingTotalCents,
  isWeekendRateDate,
  paymentChargeCents,
} from "@/lib/pricing";
import {
  buildVipPackage,
  EVENT_HOST_VIP_CATALOG_SNAPSHOT,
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

  it("never applies the karaoke test amount to VIP checkout", () => {
    expect(paymentChargeCents("karaoke", 15_800, 100)).toBe(100);
    expect(paymentChargeCents("vip", 62_000, 100)).toBe(62_000);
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
    expect(paymentChargeCents("vip", vip.totalCents, 100)).toBe(79_388);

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
    expect(
      paymentChargeCents("vip", changedQuantities.totalCents, 100),
    ).toBe(116_145);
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
});
