import { RESOURCES } from "@/lib/constants";
import { displayBookingTotalCents } from "@/lib/pricing";
import type { VenuePricingConfig } from "@/lib/pricing-config";
import { availableSlotsForResource, overlapsExisting } from "@/lib/reservations/availability";
import { CUSTOMER_MODIFICATION_LEAD_MINUTES } from "@/lib/reservations/customer-policy";
import type { Reservation } from "@/lib/types/reservation";
import { todayInVenue } from "@/lib/venue-time";

export function firstRebookingDay() {
  const date = new Date(todayInVenue() + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export function validRebookingDay(day: unknown): day is string {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(day + "T12:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day &&
    day >= firstRebookingDay();
}

// One prepaid hour. The old room fee was $69; the processing fee is not room credit.
export function royalRebookingOptions(day: string, pricing: VenuePricingConfig, existing: Reservation[]) {
  const rooms = RESOURCES.filter(room => {
    if (room.bookingType !== "karaoke") return false;
    if (room.code === "RR") return true;
    const rate = displayBookingTotalCents(room, day, 1, pricing);
    return rate > 0 && rate < 6900;
  }).map(room => ({
    code: room.code,
    name: room.name,
    capacity: room.capacityMax,
    slots: availableSlotsForResource(day, room.code, 60, existing, {
      minimumLeadMinutes: CUSTOMER_MODIFICATION_LEAD_MINUTES,
    }).filter(({ startsAt }) =>
      // Include long staff holds that began on an earlier operating day.
      !overlapsExisting(existing, room.code, startsAt, new Date(Date.parse(startsAt) + 3600000).toISOString())
    ),
  }));
  return rooms.sort((a, b) => Number(b.code === "RR") - Number(a.code === "RR"));
}

export type RebookingRoom = ReturnType<typeof royalRebookingOptions>[number];
export type RebookingReceipt = { room: string; startsAt: string; endsAt: string };
