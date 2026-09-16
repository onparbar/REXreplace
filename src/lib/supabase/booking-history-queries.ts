import { createAdminClient } from "./admin";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import {
  normalizeRexReservationNumber,
  rexHistoryRowToReservation,
  type RexHistoryRow,
} from "@/lib/reservations/rex-history";
import {
  filterReservationsByHistoryRange,
  type BookingHistoryDateBasis,
} from "@/lib/reservations/history";
import type { RexHistoryReservation } from "@/lib/types/booking-history";
import type { Reservation } from "@/lib/types/reservation";
import {
  venueCreatedRangeQueryBounds,
  venueRangeQueryBounds,
} from "./reservation-queries";
import { todayInVenue } from "@/lib/venue-time";

const PAGE_SIZE = 1000;

export async function fetchPlatformHistoryInRange(
  from: string,
  to: string,
  basis: BookingHistoryDateBasis,
): Promise<Reservation[]> {
  const supabase = createAdminClient();
  const rows: ReservationRow[] = [];
  const visitBounds = venueRangeQueryBounds(from, to);
  const createdBounds = venueCreatedRangeQueryBounds(from, to);
  for (let offset = 0; ; offset += PAGE_SIZE) {
    let query = supabase.from("reservations").select("*");
    query = basis === "created"
      ? query.gte("created_at", createdBounds.start).lt("created_at", createdBounds.endExclusive)
      : query.gte("starts_at", visitBounds.start).lte("starts_at", visitBounds.end);
    const { data, error } = await query
      .order(basis === "created" ? "created_at" : "starts_at")
      .order("id")
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as ReservationRow[]));
    if (!data || data.length < PAGE_SIZE) break;
  }
  return filterReservationsByHistoryRange(rows.map(rowToReservation), from, to, basis);
}

export async function fetchOperationalRexHistory(): Promise<Reservation[]> {
  const supabase = createAdminClient();
  const rows: ReservationRow[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await supabase.from("reservations").select("*")
      .or("gotab_sync_status.eq.rex_imported,gotab_reference.like.rex:%")
      .order("id").range(offset, offset + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as ReservationRow[]));
    if (!data || data.length < PAGE_SIZE) break;
  }
  return rows.map(rowToReservation);
}

export async function fetchArchivedRexNumbers(reservations: Reservation[]): Promise<string[]> {
  const numbers = [...new Set(reservations.map((reservation) =>
    normalizeRexReservationNumber(reservation.confirmationCode)))];
  if (!numbers.length) return [];
  const supabase = createAdminClient();
  const covered: string[] = [];
  for (let offset = 0; offset < numbers.length; offset += 100) {
    const { data, error } = await supabase.from("rex_reservation_history")
      .select("reservation_number")
      .in("reservation_number", numbers.slice(offset, offset + 100));
    if (error) throw new Error(error.message);
    covered.push(...(data ?? []).map((row) => row.reservation_number as string));
  }
  return covered;
}

function quotedSearchPattern(value: string): string {
  // Quote PostgREST's OR values as well as escaping LIKE wildcards.
  const pattern = `%${value.replace(/[\\%_]/g, "\\$&")}%`;
  return JSON.stringify(pattern);
}

export function rexHistorySearchFilter(query: string): string {
  const text = quotedSearchPattern(query.trim());
  const filters = [
    `guest_name.ilike.${text}`,
    `guest_email.ilike.${text}`,
    `reservation_number.ilike.${quotedSearchPattern(normalizeRexReservationNumber(query))}`,
  ];
  let digits = query.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  if (digits.length >= 2) filters.push(`phone_digits.like.${quotedSearchPattern(digits)}`);
  return filters.join(",");
}

export async function fetchRexHistoryReservations(options: {
  from?: string;
  to?: string;
  basis?: BookingHistoryDateBasis;
  search?: string;
}): Promise<RexHistoryReservation[]> {
  const supabase = createAdminClient();
  const rows: RexHistoryRow[] = [];
  const field = options.basis === "created" ? "created_day" : "reservation_day";
  for (let offset = 0; ; offset += PAGE_SIZE) {
    let query = supabase.from("rex_reservation_history").select("*")
      .eq("history_eligible", true)
      .lt("reservation_day", todayInVenue());
    if (options.from) query = query.gte(field, options.from);
    if (options.to) query = query.lte(field, options.to);
    if (options.search) query = query.or(rexHistorySearchFilter(options.search));
    const { data, error } = await query.order(field).order("reservation_number")
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as RexHistoryRow[]));
    if (!data || data.length < PAGE_SIZE) break;
  }
  return rows.map(rexHistoryRowToReservation);
}
