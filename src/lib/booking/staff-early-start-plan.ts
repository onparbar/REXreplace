import { addMinutes } from "date-fns";
import { intervalFitsVenueHours } from "@/lib/reservations/availability";
import type { Reservation } from "@/lib/types/reservation";
import { operatingDayInVenue } from "@/lib/venue-time";

export function staffEarlyStartPlan(reservation: Reservation, now = new Date()) {
  if (reservation.bookingType !== "karaoke" || reservation.paymentStatus !== "paid" || reservation.status !== "confirmed") {
    throw new Error("Only paid karaoke reservations that have not started can start early");
  }
  if (!Number.isInteger(reservation.durationMinutes) || reservation.durationMinutes < 5 || reservation.durationMinutes > 360) {
    throw new Error("This booking has an invalid duration");
  }
  const day = operatingDayInVenue(now.toISOString());
  if (operatingDayInVenue(reservation.startsAt) !== day || Date.parse(reservation.startsAt) <= now.getTime()) {
    throw new Error("Early start is only available before today's reservation begins");
  }
  const endsAt = addMinutes(now, reservation.durationMinutes).toISOString();
  if (!intervalFitsVenueHours(day, now.toISOString(), endsAt)) {
    throw new Error("The full booked time must fit within venue hours");
  }
  return { startsAt: now.toISOString(), endsAt, durationMinutes: reservation.durationMinutes, day };
}
