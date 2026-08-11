/** Venue timezone for calendar day boundaries (Beavercreek, OH). */
export const VENUE_TIMEZONE = "America/New_York";

type DateTimeParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

const venueDateTimeFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: VENUE_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

const venueTimeFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: VENUE_TIMEZONE,
  hour: "numeric",
  minute: "2-digit",
});

function partsInVenue(date: Date): DateTimeParts {
  const parts = venueDateTimeFormatter.formatToParts(date);
  const get = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value);

  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
    second: get("second"),
  };
}

function venueOffsetMs(date: Date): number {
  const parts = partsInVenue(date);
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return asUtc - date.getTime();
}

export function venueDateTimeToUtc(
  dayIso: string,
  hour: number,
  minute = 0,
): Date {
  const [year, month, day] = dayIso.slice(0, 10).split("-").map(Number);
  const localAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let utc = localAsUtc - venueOffsetMs(new Date(localAsUtc));

  for (let i = 0; i < 2; i += 1) {
    const next = localAsUtc - venueOffsetMs(new Date(utc));
    if (next === utc) break;
    utc = next;
  }

  return new Date(utc);
}

export function formatVenueTime(date: Date | string): string {
  return venueTimeFormatter.format(
    typeof date === "string" ? new Date(date) : date,
  );
}

export function reservationDayInVenue(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: VENUE_TIMEZONE,
  }).format(new Date(iso));
}

/** Treat post-midnight service through 1:59 AM as the prior operating day. */
export function operatingDayInVenue(iso: string): string {
  const date = new Date(iso);
  const day = reservationDayInVenue(iso);
  if (partsInVenue(date).hour >= 2) return day;
  const previous = new Date(`${day}T12:00:00Z`);
  previous.setUTCDate(previous.getUTCDate() - 1);
  return previous.toISOString().slice(0, 10);
}

export function todayInVenue(): string {
  return reservationDayInVenue(new Date().toISOString());
}

export function operatingDayNowInVenue(): string {
  return operatingDayInVenue(new Date().toISOString());
}
