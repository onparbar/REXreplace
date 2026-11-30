import type { ResourceDef } from "@/lib/constants";
import {
  DEFAULT_VENUE_PRICING,
  type KaraokePricingCode,
  type VenuePricingConfig,
} from "@/lib/pricing-config";

export function isWeekendRateDate(dateIso: string, pricing?: VenuePricingConfig): boolean {
  const [year, month, day] = dateIso.slice(0, 10).split("-").map(Number);
  if (!year || !month || !day) return false;
  const dayOfWeek = new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay();
  return dayOfWeek === 5 || dayOfWeek === 6 || (dayOfWeek === 0 && pricing?.sundayUsesWeekendRates === true);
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
  return isWeekendRateDate(dateIso, pricing)
    ? room.weekendHourlyCents
    : room.weekdayHourlyCents;
}

export function displayPriceContext(
  resource: ResourceDef,
  dateIso: string,
  pricing: VenuePricingConfig = DEFAULT_VENUE_PRICING,
): string {
  if (resource.bookingType !== "karaoke") return "from /hour";
  return isWeekendRateDate(dateIso, pricing)
    ? `${pricing.sundayUsesWeekendRates ? "Fri-Sun" : "Fri-Sat"} /hour`
    : `${pricing.sundayUsesWeekendRates ? "Mon-Thu" : "Sun-Thu"} /hour`;
}

export function displayBookingTotalCents(
  resource: ResourceDef,
  dateIso: string,
  durationHours: number,
  pricing: VenuePricingConfig = DEFAULT_VENUE_PRICING,
): number {
  const room = pricing.karaoke[resource.code as KaraokePricingCode];
  const totals = resource.bookingType === "karaoke" && room
    ? (isWeekendRateDate(dateIso, pricing) ? room.weekendTotalsCents : room.weekdayTotalsCents)
    : undefined;
  if (totals) {
    if (!Number.isFinite(durationHours) || durationHours <= 0 || durationHours > 3) {
      throw new Error("Party room reservations must be between 1 and 3 hours");
    }
    // Staff custom minutes use the marginal price between adjacent duration tiers.
    const lower = Math.floor(durationHours);
    const base = lower === 0 ? 0 : totals[lower - 1];
    return Math.round(base + (durationHours - lower) * ((totals[lower] ?? base) - base));
  }
  return Math.round(
    displayHourlyRateCents(resource, dateIso, pricing) * durationHours,
  );
}

export function bookingSavingsCents(
  resource: ResourceDef,
  dateIso: string,
  durationHours: number,
  pricing: VenuePricingConfig = DEFAULT_VENUE_PRICING,
): number {
  return Math.max(0, Math.round(displayHourlyRateCents(resource, dateIso, pricing) * durationHours) -
    displayBookingTotalCents(resource, dateIso, durationHours, pricing));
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
