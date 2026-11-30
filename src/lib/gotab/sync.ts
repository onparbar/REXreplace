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
import { operatingDayInVenue } from "@/lib/venue-time";
import {
  filterRowsByVenueDay,
  venueDayQueryBounds,
} from "@/lib/supabase/reservation-queries";
import { isGoTabConfigured } from "./config";
import {
  fetchTabsForFiscalDay,
  tabHasSuccessfulPayment,
  tabTotalCents,
  type GoTabTabNode,
} from "./tabs";
import { matchTabToReservation, reservationCheckoutTabUuid } from "./match";
import { resolveGoTabMap } from "./map-resolver";
import { parsePendingModification } from "@/lib/reservations/modification-metadata";
import { parsePendingKioskExtension } from "@/lib/reservations/kiosk-extension-metadata";
import {
  bookingCheckoutChargeCents,
  checkoutChargeCents,
} from "@/lib/booking/checkout";
import {
  checkoutAmountFromSyncStatus,
  checkoutDeadlineFromSyncStatus,
  checkoutSyncStatus,
} from "./checkout-state";
import {
  getImportedSchedule,
  mergeImportedReservations,
} from "@/lib/entertainment-schedule/client";
import { overlapsExisting } from "@/lib/reservations/availability";
import { requestKaraokeHelp } from "@/lib/help-alerts";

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
  const checkoutTabUuid = reservationCheckoutTabUuid(reservation);
  if (
    checkoutTabUuid &&
    (!tab.tabUuid || tab.tabUuid !== checkoutTabUuid)
  ) {
    return false;
  }

  const successfulPaymentCents = (tab.paymentsList ?? []).reduce(
    (total, payment) =>
      total + Number(payment.totalAmount ?? payment.subtotal ?? 0),
    0,
  );
  const expectedPaymentCents =
    checkoutAmountFromSyncStatus(reservation.gotabSyncStatus) ??
    (modification
      ? checkoutChargeCents(modification.additionalAmountCents)
      : bookingCheckoutChargeCents(reservation));
  const closedForExpectedTotal =
    tab.status === "CLOSED" && tabTotalCents(tab) >= expectedPaymentCents;
  return (
    (tabHasSuccessfulPayment(tab) &&
      successfulPaymentCents >= expectedPaymentCents) ||
    closedForExpectedTotal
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
        (r.status !== "cancelled" ||
          checkoutAmountFromSyncStatus(r.gotabSyncStatus) !== null) &&
        (r.paymentStatus === "pending" ||
          r.status === "pending_payment" ||
          parsePendingModification(r.notes) !== null),
    );
  }
  const supabase = createAdminClient();
  const queries = await Promise.all([
    supabase
      .from("reservations")
      .select("*")
      .eq("status", "pending_payment")
      .order("starts_at", { ascending: false })
      .limit(200),
    supabase
      .from("reservations")
      .select("*")
      .like("notes", "CUSTOMER_MODIFICATION:%")
      .order("updated_at", { ascending: false })
      .limit(200),
    supabase
      .from("reservations")
      .select("*")
      .eq("status", "cancelled")
      .eq("payment_status", "pending")
      .like("gotab_sync_status", "%checkout_amount_cents=%")
      .order("created_at", { ascending: false })
      .limit(200),
  ]);
  const failed = queries.find((query) => query.error);
  if (failed?.error) throw new Error(failed.error.message);
  const unique = new Map<string, ReservationRow>();
  for (const query of queries) {
    for (const row of query.data ?? []) {
      unique.set((row as ReservationRow).id, row as ReservationRow);
    }
  }
  return [...unique.values()]
    .map((row) => rowToReservation(row as ReservationRow))
    .filter(
      (reservation) =>
        reservation.status !== "cancelled" ||
        checkoutAmountFromSyncStatus(reservation.gotabSyncStatus) !== null,
    );
}

async function cancelledCheckoutCanRecover(
  reservation: Reservation,
): Promise<boolean> {
  const day = operatingDayInVenue(reservation.startsAt);
  const local = await loadReservationsForDay(day);
  const imported = (await getImportedSchedule(day, day, { requireFresh: true })).reservations;
  const kioskExtension = parsePendingKioskExtension(reservation.notes);
  const modification = parsePendingModification(reservation.notes);
  const relatedReservationId =
    kioskExtension?.sourceReservationId ?? modification?.replacesReservationId;
  const existing = mergeImportedReservations(local, imported).filter(
    (candidate) =>
      candidate.id !== reservation.id &&
      candidate.id !== relatedReservationId,
  );
  return !overlapsExisting(
    existing,
    reservation.resourceCode,
    reservation.startsAt,
    reservation.endsAt,
  );
}

async function flagPaidConflict(reservation: Reservation): Promise<void> {
  const checkoutAmount = checkoutAmountFromSyncStatus(
    reservation.gotabSyncStatus,
  );
  const checkoutDeadline = checkoutDeadlineFromSyncStatus(
    reservation.gotabSyncStatus,
  );
  const gotabSyncStatus = checkoutAmount
    ? checkoutSyncStatus(
        "paid_conflict_needs_staff",
        checkoutAmount,
        checkoutDeadline,
      )
    : "paid_conflict_needs_staff";
  if (!isSupabaseConfigured()) {
    demoUpdateReservation(reservation.id, { gotabSyncStatus });
  } else {
    await createAdminClient()
      .from("reservations")
      .update({
        gotab_sync_status: gotabSyncStatus,
        gotab_last_sync_at: new Date().toISOString(),
      })
      .eq("id", reservation.id);
  }
  await requestKaraokeHelp("Paid GoTab booking needs staff review");
}

async function applyGoTabUpdate(
  reservation: Reservation,
  tab: GoTabTabNode,
  paid: boolean,
  requestOrigin?: string,
  allowPaidNotification = true,
): Promise<boolean> {
  const checkoutTabUuid = reservationCheckoutTabUuid(reservation);
  // Reject mismatches even when unpaid; relinking first would let the next sync
  // incorrectly confirm this booking using someone else's successful payment.
  if (checkoutTabUuid && tab.tabUuid !== checkoutTabUuid) return false;
  if (reservation.status === "cancelled") {
    const recoverableExpiredCheckout =
      paid &&
      checkoutAmountFromSyncStatus(reservation.gotabSyncStatus) !== null;
    if (!recoverableExpiredCheckout) return false;
    if (!(await cancelledCheckoutCanRecover(reservation))) {
      await flagPaidConflict(reservation);
      return false;
    }
  }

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
    gotabReference: reservation.gotabReference ?? tab.tabUuid,
    gotabLastSyncAt: new Date().toISOString(),
    gotabSyncStatus: (() => {
      const state =
        paid || reservation.paymentStatus === "paid"
          ? "paid_matched"
          : "tab_matched_unpaid";
      const checkoutAmount = checkoutAmountFromSyncStatus(
        reservation.gotabSyncStatus,
      );
      const checkoutDeadline = checkoutDeadlineFromSyncStatus(
        reservation.gotabSyncStatus,
      );
      return checkoutAmount
        ? checkoutSyncStatus(state, checkoutAmount, checkoutDeadline)
        : state;
    })(),
  };

  if (paid) {
    patch.paymentStatus = "paid";
    if (
      reservation.status === "pending_payment" ||
      reservation.status === "confirmed" ||
      reservation.status === "cancelled"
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

    let updateQuery = supabase
      .from("reservations")
      .update(update)
      .eq("id", reservation.id);
    updateQuery = reservation.gotabSyncStatus
      ? updateQuery.eq("gotab_sync_status", reservation.gotabSyncStatus)
      : updateQuery.is("gotab_sync_status", null);
    updateQuery = reservation.gotabTabUuid
      ? updateQuery.eq("gotab_tab_uuid", reservation.gotabTabUuid)
      : updateQuery.is("gotab_tab_uuid", null);
    updateQuery = reservation.gotabDepositTabUuid
      ? updateQuery.eq("gotab_deposit_tab_uuid", reservation.gotabDepositTabUuid)
      : updateQuery.is("gotab_deposit_tab_uuid", null);
    const { data, error } = await updateQuery.select("id").maybeSingle();
    ok = !error && Boolean(data);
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

  const today = todayInVenue();
  const fiscalDays = new Set<string>([today]);
  // A future reservation is paid on today's GoTab fiscal day. Only add a
  // caller-supplied day for explicit recovery of earlier payment activity.
  if (calendarDayIso && calendarDayIso < today) fiscalDays.add(calendarDayIso);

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
