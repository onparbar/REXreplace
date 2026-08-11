import { formatMoney } from "@/lib/format";
import { parseVipPackage } from "@/lib/vip-package";

export const VIP_ADDONS = [
  {
    code: "drink_card",
    label: "$150 prepaid drink card",
    shortLabel: "Drink card",
  },
  {
    code: "mini_golf_tokens",
    label: "16 mini golf tokens",
    shortLabel: "Mini golf tokens",
  },
] as const;

export type VipAddonCode = (typeof VIP_ADDONS)[number]["code"];

export type VipBookingKind = "online" | "walk_in" | "event";

export const VIP_PACKAGE_NOTE =
  "The VIP section itself is completely free. Your $500 minimum goes entirely toward the food, drinks, mini golf, and extras your group chooses. Guaranteed seating, a brand new Brunswick bowling pin, and a one-time skip-the-line pass for entertainment are included at no additional charge.";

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
