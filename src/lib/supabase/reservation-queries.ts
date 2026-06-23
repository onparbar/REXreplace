import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import type { Reservation } from "@/lib/types/reservation";
import { reservationDayInVenue } from "@/lib/venue-time";
import { createAdminClient } from "./admin";

export function venueDayQueryBounds(dayIso: string): { start: string; end: string } {
  const [y, m, d] = dayIso.split("-").map(Number);
  const startDate = new Date(Date.UTC(y, m - 1, d - 1));
  const endDate = new Date(Date.UTC(y, m - 1, d + 2));
  return {
    start: `${startDate.toISOString().slice(0, 10)}T00:00:00.000Z`,
    end: `${endDate.toISOString().slice(0, 10)}T23:59:59.999Z`,
  };
}

export function venueRangeQueryBounds(
  from: string,
  to: string,
): { start: string; end: string } {
  const [y1, m1, d1] = from.split("-").map(Number);
  const [y2, m2, d2] = to.split("-").map(Number);
  const startDate = new Date(Date.UTC(y1, m1 - 1, d1 - 1));
  const endDate = new Date(Date.UTC(y2, m2 - 1, d2 + 2));
  return {
    start: `${startDate.toISOString().slice(0, 10)}T00:00:00.000Z`,
    end: `${endDate.toISOString().slice(0, 10)}T23:59:59.999Z`,
  };
}

export function filterRowsByVenueDay(
  rows: ReservationRow[],
  dayIso: string,
): ReservationRow[] {
  return rows.filter((row) => reservationDayInVenue(row.starts_at) === dayIso);
}

export function filterRowsByVenueRange(
  rows: ReservationRow[],
  from: string,
  to: string,
): ReservationRow[] {
  return rows.filter((row) => {
    const day = reservationDayInVenue(row.starts_at);
    return day >= from && day <= to;
  });
}

export async function fetchReservationsForVenueDay(
  dayIso: string,
): Promise<Reservation[]> {
  const supabase = createAdminClient();
  const { start, end } = venueDayQueryBounds(dayIso);
  const { data, error } = await supabase
    .from("reservations")
    .select("*")
    .gte("starts_at", start)
    .lte("starts_at", end)
    .order("starts_at", { ascending: true });

  if (error) throw new Error(error.message);
  return filterRowsByVenueDay((data ?? []) as ReservationRow[], dayIso).map(
    (row) => rowToReservation(row),
  );
}

export async function fetchReservationsForVenueRange(
  from: string,
  to: string,
): Promise<Reservation[]> {
  const supabase = createAdminClient();
  const { start, end } = venueRangeQueryBounds(from, to);
  const { data, error } = await supabase
    .from("reservations")
    .select("*")
    .gte("starts_at", start)
    .lte("starts_at", end)
    .order("starts_at", { ascending: true });

  if (error) throw new Error(error.message);
  return filterRowsByVenueRange((data ?? []) as ReservationRow[], from, to).map(
    (row) => rowToReservation(row),
  );
}
