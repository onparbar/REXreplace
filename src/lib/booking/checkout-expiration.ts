import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { parsePendingModification } from "@/lib/reservations/modification-metadata";
import { CHECKOUT_HOLD_MINUTES } from "@/lib/reservations/availability";
import {
  checkoutAmountFromSyncStatus,
  checkoutDeadlineFromSyncStatus,
  checkoutStateFromSyncStatus,
} from "@/lib/gotab/checkout-state";
import { cancelUnpaidGoTabCheckout } from "@/lib/gotab/rest";
import { reservationCheckoutTabUuid } from "@/lib/gotab/match";
import {
  buildExpiredCheckoutSms,
  buildExpiredVipAddonCheckoutSms,
} from "@/lib/sms/messages";
import { sendSms } from "@/lib/sms/twilio";
import type { Reservation } from "@/lib/types/reservation";

export type CheckoutExpirationResult = {
  expired: number;
  notified: number;
  notificationFailures: number;
  gotabVoided: number;
  gotabVoidFailures: number;
  paymentDetected: number;
};

export function checkoutDeadlineMs(reservation: Reservation): number {
  return (
    checkoutDeadlineFromSyncStatus(reservation.gotabSyncStatus) ??
    new Date(reservation.createdAt).getTime() + CHECKOUT_HOLD_MINUTES * 60_000
  );
}

export function checkoutIsAwaitingPayment(reservation: Reservation): boolean {
  return (
    (reservation.paymentStatus === "pending" &&
      (reservation.status === "pending_payment" ||
        (reservation.status === "cancelled" &&
          checkoutAmountFromSyncStatus(reservation.gotabSyncStatus) !== null))) ||
    parsePendingModification(reservation.notes) !== null
  );
}

export function checkoutIsExpired(
  reservation: Reservation,
  now = new Date(),
): boolean {
  return (
    checkoutIsAwaitingPayment(reservation) &&
    now.getTime() >= checkoutDeadlineMs(reservation)
  );
}

export function expirationClaimUpdate(
  reservation: Reservation,
  now = new Date(),
): Record<string, unknown> {
  const modification = parsePendingModification(reservation.notes);
  const update: Record<string, unknown> = {
    gotab_sync_status: "checkout_expiring",
    gotab_last_sync_at: now.toISOString(),
  };
  if (modification?.modificationKind === "vip_addons") {
    update.notes = modification.previousNotes ?? null;
  } else {
    update.status = "cancelled";
  }
  return update;
}

async function loadExpirationCandidates(): Promise<Reservation[]> {
  if (!isSupabaseConfigured()) return [];
  const supabase = createAdminClient();
  const queries = await Promise.all([
    supabase
      .from("reservations")
      .select("*")
      .eq("status", "pending_payment")
      .eq("payment_status", "pending")
      .order("created_at", { ascending: true })
      .limit(200),
    supabase
      .from("reservations")
      .select("*")
      .like("notes", "CUSTOMER_MODIFICATION:%")
      .order("updated_at", { ascending: true })
      .limit(200),
    supabase
      .from("reservations")
      .select("*")
      .eq("status", "cancelled")
      .eq("payment_status", "pending")
      .like("gotab_sync_status", "%checkout_amount_cents=%")
      .order("created_at", { ascending: true })
      .limit(200),
    supabase
      .from("reservations")
      .select("*")
      .in("gotab_sync_status", [
        "checkout_expiring",
        "checkout_expired_sms_failed",
      ])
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
  return [...unique.values()].map(rowToReservation);
}

async function claimExpiredCheckout(
  reservation: Reservation,
): Promise<Reservation | null> {
  const update = expirationClaimUpdate(reservation);

  let query = createAdminClient()
    .from("reservations")
    .update(update)
    .eq("id", reservation.id)
    .eq("status", reservation.status)
    .eq("payment_status", reservation.paymentStatus);
  query = reservation.gotabSyncStatus
    ? query.eq("gotab_sync_status", reservation.gotabSyncStatus)
    : query.is("gotab_sync_status", null);
  const { data, error } = await query.select("*").maybeSingle();
  if (error) throw new Error(error.message);
  return data ? rowToReservation(data as ReservationRow) : null;
}

async function finishExpirationNotification(
  reservation: Reservation,
  claimedState: string,
  sent: boolean,
): Promise<void> {
  const { error } = await createAdminClient()
    .from("reservations")
    .update({
      gotab_sync_status: sent
        ? "checkout_expired_notified"
        : "checkout_expired_sms_failed",
      gotab_last_sync_at: new Date().toISOString(),
    })
    .eq("id", reservation.id)
    .eq("gotab_sync_status", claimedState);
  if (error) throw new Error(error.message);
}

async function cancelLinkedGoTabCheckout(
  reservation: Reservation,
): Promise<"ready" | "payment_detected" | "failed" | "voided"> {
  const tabUuid = reservationCheckoutTabUuid(reservation);
  if (!tabUuid) return "ready";
  const expectedAmount =
    checkoutAmountFromSyncStatus(reservation.gotabSyncStatus) ??
    reservation.priceCents;
  try {
    const result = await cancelUnpaidGoTabCheckout(
      tabUuid,
      expectedAmount,
    );
    if (result.outcome === "voided") return "voided";
    if (result.outcome === "already_voided") return "ready";
    if (result.outcome === "payment_detected") return "payment_detected";
    return "failed";
  } catch {
    return "failed";
  }
}

export async function expireUnpaidCheckouts(
  requestOrigin?: string,
  now = new Date(),
): Promise<CheckoutExpirationResult> {
  const result: CheckoutExpirationResult = {
    expired: 0,
    notified: 0,
    notificationFailures: 0,
    gotabVoided: 0,
    gotabVoidFailures: 0,
    paymentDetected: 0,
  };
  if (!isSupabaseConfigured()) return result;

  const candidates = await loadExpirationCandidates();
  for (const reservation of candidates) {
    const isVipAddOn =
      parsePendingModification(reservation.notes)?.modificationKind ===
      "vip_addons";
    const state = checkoutStateFromSyncStatus(reservation.gotabSyncStatus);
    const durableDeadline = checkoutDeadlineFromSyncStatus(
      reservation.gotabSyncStatus,
    );
    const retryNotification =
      state === "checkout_expiring" || state === "checkout_expired_sms_failed";
    if (!retryNotification) {
      if (
        durableDeadline === null ||
        !checkoutIsAwaitingPayment(reservation) ||
        durableDeadline > now.getTime()
      ) {
        continue;
      }
    }
    const cancellation = await cancelLinkedGoTabCheckout(reservation);
    if (cancellation === "payment_detected") {
      result.paymentDetected += 1;
      continue;
    }
    if (cancellation === "failed") {
      result.gotabVoidFailures += 1;
      continue;
    }
    if (cancellation === "voided") result.gotabVoided += 1;

    const claimed = retryNotification
      ? reservation
      : await claimExpiredCheckout(reservation);
    if (!claimed) continue;
    if (!retryNotification) result.expired += 1;

    const sent = claimed.guestPhone
      ? await sendSms(
          claimed.guestPhone,
          isVipAddOn
            ? buildExpiredVipAddonCheckoutSms(requestOrigin)
            : buildExpiredCheckoutSms(requestOrigin),
        )
      : true;
    await finishExpirationNotification(
      claimed,
      retryNotification
        ? claimed.gotabSyncStatus ?? state ?? "checkout_expiring"
        : claimed.gotabSyncStatus ?? "checkout_expiring",
      sent,
    );
    if (sent) result.notified += 1;
    else result.notificationFailures += 1;
  }
  return result;
}
