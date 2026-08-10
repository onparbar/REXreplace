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
  "Each 2 hour booking includes a brand new Brunswick bowling pin, your choice of either a $150 prepaid alcohol drink card or 16 mini golf tokens, guaranteed seating, and a one time skip the line pass for entertainment.";

export function vipAddonLabel(code: string | null | undefined): string | null {
  if (!code) return null;
  return VIP_ADDONS.find((a) => a.code === code)?.label ?? code;
}

export function vipAddonShortLabel(code: string | null | undefined): string | null {
  if (!code) return null;
  return VIP_ADDONS.find((a) => a.code === code)?.shortLabel ?? code;
}
