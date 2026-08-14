import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Reservation } from "@/lib/types/reservation";
import { notifyBookingPaid } from "@/lib/booking/fulfill-paid";
import {
  demoListAllReservations,
  demoListReservations,
  demoUpdateReservation,
} from "@/lib/reservations/demo-store";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { todayInVenue } from "@/lib/venue-time";
import {
  filterRowsByVenueDay,
  venueDayQueryBounds,
} from "@/lib/supabase/reservation-queries";
import { isGoTabConfigured } from "./config";
import {
  fetchTabsForFiscalDay,
  tabHasSuccessfulPayment,
  type GoTabTabNode,
} from "./tabs";
import { matchTabToReservation } from "./match";
import { resolveGoTabMap } from "./map-resolver";
import { parsePendingModification } from "@/lib/reservations/modification-metadata";
import { parsePendingKioskExtension } from "@/lib/reservations/kiosk-extension-metadata";
import {
  bookingCheckoutChargeCents,
  checkoutChargeCents,
} from "@/lib/booking/checkout";

export type SyncResult = {
  date: string;
  tabsScanned: number;
  matched: number;
  updated: number;
  unmatchedTabs: Array<{ tabUuid?: string; name?: string; reason: string }>;
  errors: string[];
};

export function tabSatisfiesReservationPayment(
  reservation: Reservation,
  tab: GoTabTabNode,
): boolean {
  const modification = parsePendingModification(reservation.notes);
  if (
    modification?.modificationKind === "vip_addons" &&
    (!tab.tabUuid || tab.tabUuid !== reservation.gotabTabUuid)
  ) {
    return false;
  }

  const successfulPaymentCents = (tab.paymentsList ?? []).reduce(
    (total, payment) =>
      total + Number(payment.totalAmount ?? payment.subtotal ?? 0),
    0,
  );
  const expectedPaymentCents = modification
    ? checkoutChargeCents(modification.additionalAmountCents)
    : bookingCheckoutChargeCents(reservation);
  return (
    tabHasSuccessfulPayment(tab) &&
    successfulPaymentCents >= expectedPaymentCents
  );
}

async function loadReservationsForDay(dayIso: string): Promise<Reservation[]> {
  if (!isSupabaseConfigured()) {
    return demoListReservations(dayIso);
  }
  const supabase = createAdminClient();
  const { start, end } = venueDayQueryBounds(dayIso);
  const { data, error } = await supabase
    .from("reservations")
    .select("*")
    .gte("starts_at", start)
    .lte("starts_at", end);
  if (error) throw new Error(error.message);
  return filterRowsByVenueDay((data ?? []) as ReservationRow[], dayIso).map(
    (row) => rowToReservation(row),
  );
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
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("reservations")
    .select("*")
    .or("payment_status.eq.pending,status.eq.pending_payment,gotab_tab_uuid.not.is.null")
    .neq("status", "cancelled")
    .order("starts_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => rowToReservation(row as ReservationRow));
}

async function applyGoTabUpdate(
  reservation: Reservation,
  tab: GoTabTabNode,
  paid: boolean,
  requestOrigin?: string,
  allowPaidNotification = true,
): Promise<boolean> {
  if (reservation.status === "cancelled") return false;

  const pendingModification = parsePendingModification(reservation.notes);
  if (
    pendingModification?.modificationKind === "vip_addons" &&
    (!tab.tabUuid || tab.tabUuid !== reservation.gotabTabUuid)
  ) {
    return false;
  }

  const patch: Partial<Reservation> & {
    gotabTabUuid?: string | null;
    gotabLastSyncAt?: string;
    gotabSyncStatus?: string;
  } = {
    gotabTabUuid: tab.tabUuid ?? reservation.gotabTabUuid,
    gotabReference: tab.tabUuid ?? reservation.gotabReference,
    gotabLastSyncAt: new Date().toISOString(),
    gotabSyncStatus:
      paid || reservation.paymentStatus === "paid"
        ? "paid_matched"
        : "tab_matched_unpaid",
  };

  if (paid) {
    patch.paymentStatus = "paid";
    if (
      reservation.status === "pending_payment" ||
      reservation.status === "confirmed"
    ) {
      patch.status = "confirmed";
    }
  }

  let ok: boolean;
  if (!isSupabaseConfigured()) {
    demoUpdateReservation(reservation.id, patch);
    ok = true;
  } else {
    const supabase = createAdminClient();
    const update: Record<string, string | null> = {
      gotab_tab_uuid: patch.gotabTabUuid ?? null,
      gotab_reference: patch.gotabReference ?? null,
      gotab_last_sync_at: patch.gotabLastSyncAt ?? null,
      gotab_sync_status: patch.gotabSyncStatus ?? null,
    };

    if (patch.paymentStatus) update.payment_status = patch.paymentStatus;
    if (patch.status) update.status = patch.status;

    const { error } = await supabase
      .from("reservations")
      .update(update)
      .eq("id", reservation.id);
    ok = !error;
  }

  if (
    ok &&
    paid &&
    allowPaidNotification &&
    (reservation.paymentStatus !== "paid" ||
      Boolean(parsePendingKioskExtension(reservation.notes)) ||
      parsePendingModification(reservation.notes)?.modificationKind ===
        "vip_addons")
  ) {
    await notifyBookingPaid(reservation.id, requestOrigin);
  }

  return ok;
}

export async function syncGoTabForDay(
  dayIso: string,
  requestOrigin?: string,
): Promise<SyncResult> {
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
  const paidReservationIds = new Set<string>();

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

    const paid = tabSatisfiesReservationPayment(reservation, tab);
    const allowPaidNotification = !paidReservationIds.has(reservation.id);
    const ok = await applyGoTabUpdate(
      reservation,
      tab,
      paid,
      requestOrigin,
      allowPaidNotification,
    );
    if (paid && ok) paidReservationIds.add(reservation.id);
    if (ok) result.updated++;
  }

  return result;
}

/** Sync GoTab tabs opened today (when guest pays) against all pending reservations. */
export async function syncGoTabPendingPayments(
  calendarDayIso?: string,
  requestOrigin?: string,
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

  const tabs: GoTabTabNode[] = [];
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
  const paidReservationIds = new Set<string>();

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

    const paid = tabSatisfiesReservationPayment(reservation, tab);
    const allowPaidNotification = !paidReservationIds.has(reservation.id);
    const ok = await applyGoTabUpdate(
      reservation,
      tab,
      paid,
      requestOrigin,
      allowPaidNotification,
    );
    if (paid && ok) paidReservationIds.add(reservation.id);
    if (ok) result.updated++;
  }

  return result;
}
