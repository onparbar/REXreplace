/** Venue timezone for calendar day boundaries (Beavercreek, OH). */
export const VENUE_TIMEZONE = "America/New_York";

export function reservationDayInVenue(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: VENUE_TIMEZONE,
  }).format(new Date(iso));
}

export function todayInVenue(): string {
  return reservationDayInVenue(new Date().toISOString());
}
