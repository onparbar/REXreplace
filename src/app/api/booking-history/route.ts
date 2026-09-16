import { NextRequest, NextResponse } from "next/server";
import { requireStaffApi } from "@/lib/staff-request";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { demoListAllReservations } from "@/lib/reservations/demo-store";
import {
  filterReservationsByHistoryRange,
  filterSalesHistoryReservations,
  latestPaidBooking,
  sortReservationsForHistory,
  type BookingHistoryDateBasis,
} from "@/lib/reservations/history";
import { mergeRexBookingHistory } from "@/lib/reservations/rex-history";
import {
  fetchArchivedRexNumbers,
  fetchOperationalRexHistory,
  fetchPlatformHistoryInRange,
  fetchRexHistoryReservations,
} from "@/lib/supabase/booking-history-queries";
import { fetchLatestPaidReservation, fetchPastPaidReservations } from "@/lib/supabase/reservation-queries";
import { filterPastStaffReservations, MIN_STAFF_SEARCH_LENGTH } from "@/lib/reservations/staff-search";

function validDay(value: string | null): value is string {
  return Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(`${value}T12:00:00Z`)) &&
    new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value);
}

export async function GET(req: NextRequest) {
  const unauthorized = await requireStaffApi(req);
  if (unauthorized) return unauthorized;
  const headers = { "Cache-Control": "no-store" };
  const searchParam = req.nextUrl.searchParams.get("pastSearch");
  const search = searchParam?.trim().slice(0, 120);
  const from = req.nextUrl.searchParams.get("from");
  const to = req.nextUrl.searchParams.get("to");
  const basis: BookingHistoryDateBasis = req.nextUrl.searchParams.get("dateBasis") === "created"
    ? "created" : "reservation";
  if (searchParam === null && (!validDay(from) || !validDay(to) || from > to ||
    Date.parse(to) - Date.parse(from) > 366 * 10 * 86400000)) {
    return NextResponse.json({ error: "Choose a valid date range of up to ten years." }, { status: 400, headers });
  }
  if (searchParam !== null && (!search || search.length < MIN_STAFF_SEARCH_LENGTH)) {
    return NextResponse.json({ reservations: [] }, { headers });
  }
  try {
    const demo = !isSupabaseConfigured();
    if (demo) {
      const all = demoListAllReservations();
      const reservations = searchParam !== null
        ? filterPastStaffReservations(all, search!)
        : filterReservationsByHistoryRange(all, from!, to!, basis);
      return NextResponse.json({
        demo, reservations: filterSalesHistoryReservations(reservations, true),
        latestReservation: latestPaidBooking(all),
      }, { headers });
    }
    const [local, archives, operationalRex, latestReservation] = await Promise.all([
      searchParam !== null
        ? fetchPastPaidReservations(new Date().toISOString()).then((rows) => filterPastStaffReservations(rows, search!))
        : fetchPlatformHistoryInRange(from!, to!, basis),
      fetchRexHistoryReservations(searchParam !== null ? { search } : { from: from!, to: to!, basis }),
      fetchOperationalRexHistory(),
      searchParam !== null ? Promise.resolve(null) : fetchLatestPaidReservation(),
    ]);
    const covered = await fetchArchivedRexNumbers(operationalRex);
    const merged = filterSalesHistoryReservations(
      mergeRexBookingHistory(local, archives, operationalRex, covered), true,
    );
    const sorted = sortReservationsForHistory(merged, searchParam !== null ? "reservation" : basis);
    return NextResponse.json({
      demo, reservations: searchParam !== null ? sorted.reverse() : sorted,
      latestReservation,
    }, { headers });
  } catch {
    return NextResponse.json({ error: "Booking history could not be loaded. Please try refreshing." }, { status: 503, headers });
  }
}
