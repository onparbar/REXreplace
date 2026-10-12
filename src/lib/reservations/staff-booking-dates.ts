import { VENUE_TIMEZONE } from "@/lib/venue-time";

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: VENUE_TIMEZONE,
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
});
const timeFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: VENUE_TIMEZONE,
  hour: "numeric",
  minute: "2-digit",
});

export function staffBookingDateTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Not recorded";
  return `${dateFormatter.format(date)} at ${timeFormatter.format(date)}`;
}
