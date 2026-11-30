import { KARAOKE_MAX_BOOKING_HOURS, resourceByCode } from "@/lib/constants";
import { parsePartyRoomPackage } from "@/lib/party-room-package";
import { displayBookingTotalCents } from "@/lib/pricing";
import type { VenuePricingConfig } from "@/lib/pricing-config";
import type { Reservation } from "@/lib/types/reservation";
import { operatingDayInVenue } from "@/lib/venue-time";

export function partyRoomExtensionPrice(source: Reservation, addedMinutes: number, pricing: VenuePricingConfig): number {
  const resource = resourceByCode(source.resourceCode);
  const durationMinutes = source.durationMinutes + addedMinutes;
  if (!resource || resource.bookingType !== "karaoke" || !Number.isInteger(addedMinutes) || addedMinutes < 60 || addedMinutes % 60 !== 0 || durationMinutes > KARAOKE_MAX_BOOKING_HOURS * 60) {
    throw new Error("Party room reservations have a 3-hour maximum, including added time");
  }
  const tiered = Boolean(pricing.karaoke[source.resourceCode as keyof typeof pricing.karaoke]?.weekdayTotalsCents);
  if (!tiered) return displayBookingTotalCents(resource, operatingDayInVenue(source.startsAt), addedMinutes / 60, pricing);
  const extrasCents = parsePartyRoomPackage(source.notes)?.totalCents ?? 0;
  const alreadyPaidForRoom = Math.max(0, source.priceCents - extrasCents);
  const difference = Math.max(0, displayBookingTotalCents(resource, operatingDayInVenue(source.startsAt), durationMinutes / 60, pricing) - alreadyPaidForRoom);
  if (difference === 0) throw new Error("Your existing payment covers this package. Please ask staff to add the time; no new payment is needed.");
  return difference;
}
