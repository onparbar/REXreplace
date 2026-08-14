import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { demoListReservations } from "@/lib/reservations/demo-store";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import {
  markReservationPaid,
  notifyBookingPaid,
} from "@/lib/booking/fulfill-paid";
import type { GoTabWebhookPayload } from "./webhook";
import { syncGoTabForDay, syncGoTabPendingPayments } from "./sync";
import { operatingDayInVenue, todayInVenue } from "@/lib/venue-time";
import { parsePendingModification } from "@/lib/reservations/modification-metadata";
import { parsePendingKioskExtension } from "@/lib/reservations/kiosk-extension-metadata";

async function findReservationByTabUuid(tabUuid: string) {
  if (!isSupabaseConfigured()) {
    const all = demoListReservations();
    return all.find((r) => r.gotabTabUuid === tabUuid) ?? null;
  }
  const supabase = createAdminClient();
  const { data } = await supabase
    .from("reservations")
    .select("*")
    .eq("gotab_tab_uuid", tabUuid)
    .maybeSingle();
  return data ? rowToReservation(data as ReservationRow) : null;
}

async function markPaidByTabUuid(tabUuid: string, requestOrigin?: string) {
  const reservation = await findReservationByTabUuid(tabUuid);
  if (!reservation) return { ok: false, reason: "no_linked_reservation" };

  const pendingVipAddons =
    parsePendingModification(reservation.notes)?.modificationKind ===
    "vip_addons";
  if (pendingVipAddons) {
    await syncGoTabPendingPayments(
      operatingDayInVenue(reservation.startsAt),
      requestOrigin,
    );
    const refreshed = await findReservationByTabUuid(tabUuid);
    const fulfilled =
      parsePendingModification(refreshed?.notes)?.modificationKind !==
      "vip_addons";
    return fulfilled
      ? { ok: true, reservationId: reservation.id }
      : { ok: false, reason: "vip_addon_payment_not_fully_reconciled" };
  }

  const wasPaid = reservation.paymentStatus === "paid";
  const pendingKioskExtension = Boolean(
    parsePendingKioskExtension(reservation.notes),
  );
  const updated = await markReservationPaid(reservation.id, {
    gotabTabUuid: tabUuid,
    gotabSyncStatus: "webhook_paid",
  });

  if ((!wasPaid || pendingKioskExtension) && updated) {
    await notifyBookingPaid(updated.id, requestOrigin);
  }

  return { ok: true, reservationId: reservation.id };
}

export async function processGoTabWebhook(
  payload: GoTabWebhookPayload,
  requestOrigin?: string,
): Promise<{ action: string; detail?: string }> {
  const type = payload.type;
  const tabUuid =
    payload.targetUuid ||
    (typeof payload.data?.tabUuid === "string" ? payload.data.tabUuid : null);

  if (type === "CLOSE_TAB" && tabUuid) {
    const result = await markPaidByTabUuid(tabUuid, requestOrigin);
    if (result.ok) {
      return { action: "marked_paid", detail: result.reservationId };
    }
    const day = todayInVenue();
    await syncGoTabForDay(day);
    return { action: "close_tab_sync_day", detail: result.reason };
  }

  if (
    (type === "ORDER_PLACED" || type === "ITEM_ADDED" || type === "OPEN_TAB") &&
    tabUuid
  ) {
    const day = todayInVenue();
    await syncGoTabForDay(day);
    return { action: "sync_day", detail: day };
  }

  return { action: "ignored", detail: type };
}
