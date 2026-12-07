import { reservationDayInVenue, venueDateTimeToUtc } from "@/lib/venue-time";

export function staffEventDurationToEnd(startsAt: string, endTime: string): number {
  if (!Number.isFinite(Date.parse(startsAt)) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(endTime)) {
    throw new Error("Enter a valid event start and end time");
  }
  const [hour, minute] = endTime.split(":").map(Number);
  const day = reservationDayInVenue(startsAt);
  let end = venueDateTimeToUtc(day, hour, minute);
  if (end.getTime() <= Date.parse(startsAt)) end = venueDateTimeToUtc(day, hour + 24, minute);
  return (end.getTime() - Date.parse(startsAt)) / 60_000;
}

export function staffEventEndTime(startsAt: string, minutes: number): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .format(new Date(Date.parse(startsAt) + minutes * 60_000));
}

export function staffEventOverlapsVenueRange(start: string, end: string, from: string, to: string): boolean {
  const next = new Date(`${to}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return Date.parse(start) < venueDateTimeToUtc(next.toISOString().slice(0, 10), 2).getTime() &&
    Date.parse(end) + 20 * 60_000 > venueDateTimeToUtc(from, 2).getTime();
}
