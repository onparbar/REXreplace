import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { demoListReservations } from "@/lib/reservations/demo-store";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import {
  markReservationPaid,
  notifyBookingPaid,
} from "@/lib/booking/fulfill-paid";
import type { GoTabWebhookPayload } from "./webhook";
import { syncGoTabForDay } from "./sync";
import { todayInVenue } from "@/lib/venue-time";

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

  const wasPaid = reservation.paymentStatus === "paid";
  const updated = await markReservationPaid(reservation.id, {
    gotabTabUuid: tabUuid,
    gotabSyncStatus: "webhook_paid",
  });

  if (!wasPaid && updated) {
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
