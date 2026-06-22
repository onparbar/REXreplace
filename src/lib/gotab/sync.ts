import { isSupabaseConfigured } from "@/lib/supabase/env";
import type { Reservation } from "@/lib/types/reservation";
import {
  demoListAllReservations,
  demoListReservations,
  demoUpdateReservation,
} from "@/lib/reservations/demo-store";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { reservationDayInVenue, todayInVenue } from "@/lib/venue-time";
import { createClient } from "@supabase/supabase-js";
import { isGoTabConfigured } from "./config";
import {
  fetchTabsForFiscalDay,
  tabHasSuccessfulPayment,
  tabTotalCents,
  type GoTabTabNode,
} from "./tabs";
import { matchTabToReservation } from "./match";
import { resolveGoTabMap } from "./map-resolver";

export type SyncResult = {
  date: string;
  tabsScanned: number;
  matched: number;
  updated: number;
  unmatchedTabs: Array<{ tabUuid?: string; name?: string; reason: string }>;
  errors: string[];
};

function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!.trim();
  return createClient(url, key);
}

async function loadReservationsForDay(dayIso: string): Promise<Reservation[]> {
  if (!isSupabaseConfigured()) {
    return demoListReservations(dayIso);
  }
  const supabase = adminClient();
  const { data, error } = await supabase
    .from("reservations")
    .select("*")
    .gte("starts_at", `${dayIso}T00:00:00.000Z`)
    .lte("starts_at", `${dayIso}T23:59:59.999Z`);
  if (error) throw new Error(error.message);
  return (data ?? [])
    .map((row) => rowToReservation(row as ReservationRow))
    .filter((r) => reservationDayInVenue(r.startsAt) === dayIso);
}

async function loadReservationsForMatching(): Promise<Reservation[]> {
  if (!isSupabaseConfigured()) {
    return demoListAllReservations().filter(
      (r) =>
        r.gotabTabUuid ||
        r.paymentStatus === "pending" ||
        r.status === "pending_payment",
    );
  }
  const supabase = adminClient();
  const { data, error } = await supabase
    .from("reservations")
    .select("*")
    .or("payment_status.eq.pending,status.eq.pending_payment,gotab_tab_uuid.not.is.null")
    .order("starts_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => rowToReservation(row as ReservationRow));
}

async function applyGoTabUpdate(
  reservation: Reservation,
  tab: GoTabTabNode,
  paid: boolean,
): Promise<boolean> {
  const patch: Partial<Reservation> & {
    gotabTabUuid?: string | null;
    gotabLastSyncAt?: string;
    gotabSyncStatus?: string;
  } = {
    gotabTabUuid: tab.tabUuid ?? reservation.gotabTabUuid,
    gotabReference: tab.tabUuid ?? reservation.gotabReference,
    gotabLastSyncAt: new Date().toISOString(),
    gotabSyncStatus: paid ? "paid_matched" : "tab_matched_unpaid",
  };

  if (paid) {
    patch.paymentStatus = "paid";
    if (
      reservation.status === "pending_payment" ||
      reservation.status === "confirmed"
    ) {
      patch.status = "confirmed";
    }
    const cents = tabTotalCents(tab);
    if (cents > 0) patch.priceCents = cents;
  }

  if (!isSupabaseConfigured()) {
    demoUpdateReservation(reservation.id, patch);
    return true;
  }

  const supabase = adminClient();
  const { error } = await supabase
    .from("reservations")
    .update({
      gotab_tab_uuid: patch.gotabTabUuid,
      gotab_reference: patch.gotabReference,
      gotab_last_sync_at: patch.gotabLastSyncAt,
      gotab_sync_status: patch.gotabSyncStatus,
      payment_status: patch.paymentStatus,
      status: patch.status,
      price_cents: patch.priceCents,
    })
    .eq("id", reservation.id);

  return !error;
}

export async function syncGoTabForDay(dayIso: string): Promise<SyncResult> {
  const result: SyncResult = {
    date: dayIso,
    tabsScanned: 0,
    matched: 0,
    updated: 0,
    unmatchedTabs: [],
    errors: [],
  };

  if (!isGoTabConfigured()) {
    result.errors.push("GoTab is not configured. Add API keys to .env.local.");
    return result;
  }

  let tabs: GoTabTabNode[];
  try {
    tabs = await fetchTabsForFiscalDay(dayIso);
  } catch (e) {
    result.errors.push(e instanceof Error ? e.message : "Failed to fetch tabs");
    return result;
  }

  result.tabsScanned = tabs.length;
  const reservations = await loadReservationsForDay(dayIso);
  const resolved = await resolveGoTabMap();

  for (const tab of tabs) {
    const { reservationId, reason } = matchTabToReservation(
      tab,
      reservations,
      resolved.productMap,
    );
    if (!reservationId) {
      result.unmatchedTabs.push({
        tabUuid: tab.tabUuid,
        name: tab.name,
        reason,
      });
      continue;
    }

    result.matched++;
    const reservation = reservations.find((r) => r.id === reservationId);
    if (!reservation) continue;

    const paid = tabHasSuccessfulPayment(tab) || tab.status === "CLOSED";
    const ok = await applyGoTabUpdate(reservation, tab, paid);
    if (ok) result.updated++;
  }

  return result;
}

/** Sync GoTab tabs opened today (when guest pays) against all pending reservations. */
export async function syncGoTabPendingPayments(
  calendarDayIso?: string,
): Promise<SyncResult> {
  const result: SyncResult = {
    date: calendarDayIso ?? todayInVenue(),
    tabsScanned: 0,
    matched: 0,
    updated: 0,
    unmatchedTabs: [],
    errors: [],
  };

  if (!isGoTabConfigured()) {
    result.errors.push("GoTab is not configured. Add API keys to .env.local.");
    return result;
  }

  const fiscalDays = new Set<string>([todayInVenue()]);
  if (calendarDayIso) fiscalDays.add(calendarDayIso);

  let tabs: GoTabTabNode[] = [];
  try {
    const seen = new Set<string>();
    for (const day of fiscalDays) {
      for (const tab of await fetchTabsForFiscalDay(day)) {
        if (tab.tabUuid && !seen.has(tab.tabUuid)) {
          seen.add(tab.tabUuid);
          tabs.push(tab);
        }
      }
    }
  } catch (e) {
    result.errors.push(e instanceof Error ? e.message : "Failed to fetch tabs");
    return result;
  }

  result.tabsScanned = tabs.length;
  const reservations = await loadReservationsForMatching();
  const resolved = await resolveGoTabMap();

  for (const tab of tabs) {
    const { reservationId, reason } = matchTabToReservation(
      tab,
      reservations,
      resolved.productMap,
    );
    if (!reservationId) {
      result.unmatchedTabs.push({
        tabUuid: tab.tabUuid,
        name: tab.name,
        reason,
      });
      continue;
    }

    result.matched++;
    const reservation = reservations.find((r) => r.id === reservationId);
    if (!reservation) continue;

    const paid = tabHasSuccessfulPayment(tab) || tab.status === "CLOSED";
    const ok = await applyGoTabUpdate(reservation, tab, paid);
    if (ok) result.updated++;
  }

  return result;
}
