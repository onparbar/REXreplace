import { formatMoney } from "@/lib/format";
import { parseVipPackage } from "@/lib/vip-package";

export const VIP_ADDONS = [
  {
    code: "drink_card",
    label: "$50 prepaid drink card",
    shortLabel: "Drink card",
  },
  {
    code: "mini_golf_tokens",
    label: "16 mini golf passes",
    shortLabel: "Mini golf passes",
  },
] as const;

export type VipAddonCode = (typeof VIP_ADDONS)[number]["code"];

export type VipBookingKind = "online" | "walk_in" | "event";

export const VIP_PACKAGE_INCLUDED = [
  "VIP seating for two hours",
  "One-time skip-the-line pass",
  "Brand-new Brunswick bowling pin",
  "Free soda for the whole group",
] as const;

export const VIP_PACKAGE_NOTE =
  "Your $500 minimum goes entirely toward the food, drinks, mini golf, and extras your group chooses.";

export function vipAddonLabel(code: string | null | undefined): string | null {
  if (!code) return null;
  const vipPackage = parseVipPackage(code);
  if (vipPackage) {
    return vipPackage.items
      .map(
        (item) =>
          `${item.quantity}x ${item.label} (${formatMoney(item.totalCents)})`,
      )
      .join(" · ");
  }
  return VIP_ADDONS.find((a) => a.code === code)?.label ?? code;
}

export function vipAddonShortLabel(code: string | null | undefined): string | null {
  if (!code) return null;
  const vipPackage = parseVipPackage(code);
  if (vipPackage) return `${formatMoney(vipPackage.totalCents)} package`;
  return VIP_ADDONS.find((a) => a.code === code)?.shortLabel ?? code;
}

export function vipPackageSummaryLines(
  code: string | null | undefined,
): string[] {
  const vipPackage = parseVipPackage(code);
  if (!vipPackage) {
    const legacy = vipAddonLabel(code);
    return legacy ? [legacy] : [];
  }
  return vipPackage.items.map(
    (item) =>
      `${item.quantity}x ${item.label}: ${formatMoney(item.totalCents)}`,
  );
}

export function vipPackagePricingLines(
  code: string | null | undefined,
): string[] {
  const vipPackage = parseVipPackage(code);
  if (
    !vipPackage ||
    vipPackage.spendSubtotalCents === undefined ||
    vipPackage.salesTaxCents === undefined ||
    vipPackage.gratuityCents === undefined
  ) {
    return [];
  }
  return [
    `Spend subtotal: ${formatMoney(vipPackage.spendSubtotalCents)}`,
    `Sales tax (6.75%): ${formatMoney(vipPackage.salesTaxCents)}`,
    `VIP gratuity (20%): ${formatMoney(vipPackage.gratuityCents)}`,
    `Total: ${formatMoney(vipPackage.totalCents)}`,
  ];
}

export function vipPackageCheckoutLabel(
  code: string | null | undefined,
): string | null {
  const vipPackage = parseVipPackage(code);
  if (
    !vipPackage ||
    vipPackage.spendSubtotalCents === undefined ||
    vipPackage.salesTaxCents === undefined ||
    vipPackage.gratuityCents === undefined
  ) {
    return null;
  }
  return `${formatMoney(vipPackage.spendSubtotalCents)} package + ${formatMoney(vipPackage.salesTaxCents)} tax + ${formatMoney(vipPackage.gratuityCents)} gratuity`;
}
