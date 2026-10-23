import { isWeekendRateDate } from "@/lib/pricing";
import { operatingDayInVenue, venueDateTimeToUtc } from "@/lib/venue-time";
import type { Reservation } from "@/lib/types/reservation";

export const KARAOKE_END_TIME_ERROR =
  "Karaoke rooms must end by 12:30 AM Friday-Saturday and 11:00 PM Sunday-Thursday";

export function bookingClosingTime(
  dayIso: string,
  bookingType: Reservation["bookingType"] = "karaoke",
): Date {
  if (!isWeekendRateDate(dayIso)) return venueDateTimeToUtc(dayIso, 23);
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
    end <= start ||
    end > bookingClosingTime(operatingDayInVenue(startsAt))
  ) {
    throw new Error(KARAOKE_END_TIME_ERROR);
  }
}
