import type { ResourceDef } from "@/lib/constants";
import {
  DEFAULT_VENUE_PRICING,
  type KaraokePricingCode,
  type VenuePricingConfig,
} from "@/lib/pricing-config";

export function isWeekendRateDate(dateIso: string): boolean {
  const [year, month, day] = dateIso.slice(0, 10).split("-").map(Number);
  if (!year || !month || !day) return false;
  const dayOfWeek = new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay();
  return dayOfWeek === 5 || dayOfWeek === 6;
}

export function displayHourlyRateCents(
  resource: ResourceDef,
  dateIso: string,
  pricing: VenuePricingConfig = DEFAULT_VENUE_PRICING,
): number {
  if (resource.bookingType !== "karaoke") {
    return resource.hourlyRateCents;
  }
  const room = pricing.karaoke[resource.code as KaraokePricingCode];
  if (!room) return resource.hourlyRateCents;
  return isWeekendRateDate(dateIso)
    ? room.weekendHourlyCents
    : room.weekdayHourlyCents;
}

export function displayPriceContext(
  resource: ResourceDef,
  dateIso: string,
): string {
  if (resource.bookingType !== "karaoke") return "from /hour";
  return isWeekendRateDate(dateIso) ? "Fri-Sat /hour" : "Sun-Thu /hour";
}

export function displayBookingTotalCents(
  resource: ResourceDef,
  dateIso: string,
  durationHours: number,
  pricing: VenuePricingConfig = DEFAULT_VENUE_PRICING,
): number {
  return Math.round(
    displayHourlyRateCents(resource, dateIso, pricing) * durationHours,
  );
}

export function staffBookingTotalCents(
  resource: ResourceDef,
  dateIso: string,
  durationHours: number,
  pricing: VenuePricingConfig = DEFAULT_VENUE_PRICING,
): number {
  return resource.bookingType === "vip"
    ? pricing.vip.minimumSpendCents
    : displayBookingTotalCents(resource, dateIso, durationHours, pricing);
}

export type ModificationPriceQuote = {
  previousPaidCents: number;
  nextRetailCents: number;
  additionalAmountCents: number;
  retainedPaidCents: number;
};

function validPriceCents(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${label} must be a non-negative amount`);
  }
  return Math.round(value);
}

/**
 * A lower-priced change never creates a refund or credit. The amount already
 * paid remains attached to the reservation and only a positive difference is
 * charged.
 */
export function modificationPriceQuote(
  previousPaidCents: number,
  nextRetailCents: number,
): ModificationPriceQuote {
  const previous = validPriceCents(previousPaidCents, "Previous payment");
  const next = validPriceCents(nextRetailCents, "Updated reservation price");
  const additionalAmountCents = Math.max(0, next - previous);
  return {
    previousPaidCents: previous,
    nextRetailCents: next,
    additionalAmountCents,
    retainedPaidCents: previous + additionalAmountCents,
  };
}
