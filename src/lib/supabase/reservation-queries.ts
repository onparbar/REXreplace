import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import type { Reservation } from "@/lib/types/reservation";
import { operatingDayInVenue } from "@/lib/venue-time";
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
  return rows.filter((row) => operatingDayInVenue(row.starts_at) === dayIso);
}

export function filterRowsByVenueRange(
  rows: ReservationRow[],
  from: string,
  to: string,
): ReservationRow[] {
  return rows.filter((row) => {
    const day = operatingDayInVenue(row.starts_at);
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

export async function fetchFuturePaidReservations(
  nowIso = new Date().toISOString(),
): Promise<Reservation[]> {
  const supabase = createAdminClient();
  const rows: ReservationRow[] = [];
  const pageSize = 1000;
  let offset = 0;

  while (true) {
    const { data, error } = await supabase
      .from("reservations")
      .select("*")
      .eq("payment_status", "paid")
      .gte("starts_at", nowIso)
      .order("starts_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (error) throw new Error(error.message);
    const page = (data ?? []) as ReservationRow[];
    rows.push(...page);
    if (page.length < pageSize) break;
    offset += pageSize;
  }

  return rows.map((row) => rowToReservation(row));
}

export async function fetchPastPaidReservations(
  nowIso = new Date().toISOString(),
): Promise<Reservation[]> {
  const supabase = createAdminClient();
  const rows: ReservationRow[] = [];
  const pageSize = 1000;
  let offset = 0;

  while (true) {
    const { data, error } = await supabase
      .from("reservations")
      .select("*")
      .eq("payment_status", "paid")
      .lte("ends_at", nowIso)
      .order("starts_at", { ascending: false })
      .order("id", { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (error) throw new Error(error.message);
    const page = (data ?? []) as ReservationRow[];
    rows.push(...page);
    if (page.length < pageSize) break;
    offset += pageSize;
  }

  return rows.map((row) => rowToReservation(row));
}
