import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import type { Reservation } from "@/lib/types/reservation";
import {
  operatingDayInVenue,
  reservationDayInVenue,
  venueDateTimeToUtc,
} from "@/lib/venue-time";
import { latestPaidBooking } from "@/lib/reservations/history";
import { staffEventOverlapsVenueRange } from "@/lib/reservations/staff-event-time";
import { createAdminClient } from "./admin";

function addIsoDays(dayIso: string, days: number): string {
  const date = new Date(`${dayIso.slice(0, 10)}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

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

export function venueCreatedRangeQueryBounds(
  from: string,
  to: string,
): { start: string; endExclusive: string } {
  return {
    start: venueDateTimeToUtc(from, 0).toISOString(),
    endExclusive: venueDateTimeToUtc(addIsoDays(to, 1), 0).toISOString(),
  };
}

export function filterRowsByVenueDay(
  rows: ReservationRow[],
  dayIso: string,
): ReservationRow[] {
  return filterRowsByVenueRange(rows, dayIso, dayIso);
}

export function filterRowsByVenueRange(
  rows: ReservationRow[],
  from: string,
  to: string,
): ReservationRow[] {
  return rows.filter((row) => {
    const day = operatingDayInVenue(row.starts_at);
    if (day >= from && day <= to) return true;
    // Long staff event holds can carry into another operating day.
    return row.gotab_sync_status === "staff_event_booking" && staffEventOverlapsVenueRange(row.starts_at, row.ends_at, from, to);
  });
}

export function filterRowsByCreatedVenueRange(
  rows: ReservationRow[],
  from: string,
  to: string,
): ReservationRow[] {
  return rows.filter((row) => {
    const day = reservationDayInVenue(row.created_at);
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

export async function fetchReservationsCreatedForVenueRange(
  from: string,
  to: string,
): Promise<Reservation[]> {
  const supabase = createAdminClient();
  const { start, endExclusive } = venueCreatedRangeQueryBounds(from, to);
  const { data, error } = await supabase
    .from("reservations")
    .select("*")
    .gte("created_at", start)
    .lt("created_at", endExclusive)
    .order("created_at", { ascending: false })
    .order("id", { ascending: true });

  if (error) throw new Error(error.message);
  return filterRowsByCreatedVenueRange(
    (data ?? []) as ReservationRow[],
    from,
    to,
  ).map((row) => rowToReservation(row));
}

export async function fetchLatestPaidReservation(): Promise<Reservation | null> {
  const supabase = createAdminClient();
  const pageSize = 100;
  let offset = 0;

  while (true) {
    const { data, error } = await supabase
      .from("reservations")
      .select("*")
      .eq("payment_status", "paid")
      .neq("status", "cancelled")
      .order("created_at", { ascending: false })
      .order("updated_at", { ascending: false })
      .order("starts_at", { ascending: false })
      .order("id", { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (error) throw new Error(error.message);
    const page = (data ?? []) as ReservationRow[];
    const latest = latestPaidBooking(page.map(rowToReservation));
    if (latest) return latest;
    if (page.length < pageSize) return null;
    offset += pageSize;
  }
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
