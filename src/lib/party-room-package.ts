import type { VenuePricingConfig } from "@/lib/pricing-config";

const PREFIX = "PARTY_ROOM_PACKAGE:";

export type PartyRoomAddons = { bowlingPin?: boolean };
export type PartyRoomPackage = {
  version: 1;
  items: Array<{ code: string; label: string; quantity: number; unitPriceCents: number }>;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
};

export function quotePartyRoomAddons(input: PartyRoomAddons | null | undefined, pricing: VenuePricingConfig): PartyRoomPackage {
  if (input && (typeof input !== "object" || Array.isArray(input) ||
    Object.keys(input).some(key => key !== "bowlingPin") ||
    Object.values(input).some(value => typeof value !== "boolean"))) {
    throw new Error("Choose valid party room extras");
  }
  const prices = pricing.partyRoomExtras;
  if (input?.bowlingPin && !prices) throw new Error("Party room extras are not available");
  const items: PartyRoomPackage["items"] = [];
  if (input?.bowlingPin && prices) items.push({ code: "bowling-pin", label: "Signable bowling pin", quantity: 1, unitPriceCents: prices.bowlingPinCents });
  const subtotalCents = items.reduce((sum, item) => sum + item.unitPriceCents, 0);
  const taxCents = Math.round(subtotalCents * (prices?.salesTaxBasisPoints ?? 0) / 10_000);
  return { version: 1, items, subtotalCents, taxCents, totalCents: subtotalCents + taxCents };
}

export function withPartyRoomPackage(notes: string | null | undefined, value: PartyRoomPackage): string | null {
  const existing = (notes ?? "").split("\n").filter(line => !line.startsWith(PREFIX)).join("\n");
  return [existing, value.items.length ? `${PREFIX}${JSON.stringify(value)}` : ""].filter(Boolean).join("\n") || null;
}

export function parsePartyRoomPackage(notes: string | null | undefined, depth = 0): PartyRoomPackage | null {
  if (!notes || depth > 5) return null;
  const line = notes.split("\n").find(value => value.startsWith(PREFIX));
  try {
    if (line) {
      const value = JSON.parse(line.slice(PREFIX.length)) as PartyRoomPackage;
      if (value.version !== 1 || !Array.isArray(value.items) || !value.items.every(item =>
        typeof item.label === "string" && typeof item.code === "string" && item.quantity === 1 &&
        Number.isSafeInteger(item.unitPriceCents) && item.unitPriceCents >= 0) ||
        ![value.subtotalCents, value.taxCents, value.totalCents].every(amount => Number.isSafeInteger(amount) && amount >= 0) ||
        value.subtotalCents !== value.items.reduce((sum, item) => sum + item.unitPriceCents, 0) ||
        value.totalCents !== value.subtotalCents + value.taxCents) return null;
      return value;
    }
    if (notes.startsWith("CUSTOMER_MODIFICATION:")) {
      return parsePartyRoomPackage((JSON.parse(notes.slice("CUSTOMER_MODIFICATION:".length)) as { previousNotes?: string }).previousNotes, depth + 1);
    }
  } catch { return null; }
  return null;
}

export function partyRoomAddonLines(notes: string | null | undefined): string[] {
  return parsePartyRoomPackage(notes)?.items.map(item => `${item.quantity} x ${item.label}`) ?? [];
}
