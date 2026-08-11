import type { ResourceDef } from "@/lib/constants";
import type { BookingType } from "@/lib/types/reservation";

const WEEKEND_KARAOKE_RATES_CENTS: Partial<Record<string, number>> = {
  DI: 7900,
  GR: 7900,
  OR: 6900,
  P: 6900,
  RR: 6900,
};

export function isWeekendRateDate(dateIso: string): boolean {
  const [year, month, day] = dateIso.slice(0, 10).split("-").map(Number);
  if (!year || !month || !day) return false;
  const dayOfWeek = new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay();
  return dayOfWeek === 5 || dayOfWeek === 6;
}

export function displayHourlyRateCents(
  resource: ResourceDef,
  dateIso: string,
): number {
  if (resource.bookingType !== "karaoke" || !isWeekendRateDate(dateIso)) {
    return resource.hourlyRateCents;
  }
  return WEEKEND_KARAOKE_RATES_CENTS[resource.code] ?? resource.hourlyRateCents;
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
): number {
  return Math.round(displayHourlyRateCents(resource, dateIso) * durationHours);
}

export function paymentChargeCents(
  bookingType: BookingType,
  totalCents: number,
  testAmountCents: number,
): number {
  if (bookingType === "vip") return totalCents;
  return testAmountCents > 0 ? testAmountCents : totalCents;
}
