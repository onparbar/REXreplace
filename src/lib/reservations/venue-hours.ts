import { isWeekendRateDate } from "@/lib/pricing";
import { formatVenueTime, operatingDayInVenue, venueDateTimeToUtc } from "@/lib/venue-time";
import type { Reservation } from "@/lib/types/reservation";

export const KARAOKE_END_TIME_ERROR =
  "Karaoke rooms must end by 12:30 AM Friday-Saturday and 10:30 PM Sunday-Thursday";

const KARAOKE_DATE_HOURS: Readonly<Record<string, { open: number; close: number }>> = {
  "2026-12-24": { open: 11, close: 15 },
  "2026-12-25": { open: 16, close: 22 },
};

export function bookingOpeningTime(
  dayIso: string,
  bookingType: Reservation["bookingType"] = "karaoke",
): Date {
  return venueDateTimeToUtc(dayIso, bookingType === "karaoke" ? KARAOKE_DATE_HOURS[dayIso]?.open ?? 11 : 11);
}

export function bookingClosingTime(
  dayIso: string,
  bookingType: Reservation["bookingType"] = "karaoke",
): Date {
  const specialHours = bookingType === "karaoke" ? KARAOKE_DATE_HOURS[dayIso] : undefined;
  if (specialHours) return venueDateTimeToUtc(dayIso, specialHours.close);
  if (!isWeekendRateDate(dayIso)) {
    return bookingType === "karaoke"
      ? venueDateTimeToUtc(dayIso, 22, 30)
      : venueDateTimeToUtc(dayIso, 23);
  }
  return bookingType === "karaoke"
    ? venueDateTimeToUtc(dayIso, 24, 30)
    : venueDateTimeToUtc(dayIso, 25);
}

export function assertKaraokeEndTime(startsAt: string, endsAt: string): void {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  if (
    !Number.isFinite(start.getTime()) ||
    !Number.isFinite(end.getTime()) ||
    end <= start
  ) {
    throw new Error(KARAOKE_END_TIME_ERROR);
  }
  const day = operatingDayInVenue(startsAt);
  const opening = bookingOpeningTime(day);
  const closing = bookingClosingTime(day);
  const specialHours = KARAOKE_DATE_HOURS[day];
  if (end > closing || (specialHours && start < opening)) {
    throw new Error(specialHours
      ? `Karaoke rooms on ${day} are available from ${formatVenueTime(opening)} to ${formatVenueTime(closing)}`
      : KARAOKE_END_TIME_ERROR);
  }
}
