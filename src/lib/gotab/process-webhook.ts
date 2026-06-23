import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { demoListReservations, demoUpdateReservation } from "@/lib/reservations/demo-store";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import type { GoTabWebhookPayload } from "./webhook";
import { syncGoTabForDay } from "./sync";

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

async function markPaidByTabUuid(tabUuid: string) {
  const reservation = await findReservationByTabUuid(tabUuid);
  if (!reservation) return { ok: false, reason: "no_linked_reservation" };

  const patch = {
    paymentStatus: "paid" as const,
    status:
      reservation.status === "pending_payment"
        ? ("confirmed" as const)
        : reservation.status,
    gotabTabUuid: tabUuid,
    gotabSyncStatus: "webhook_paid",
    gotabLastSyncAt: new Date().toISOString(),
  };

  if (!isSupabaseConfigured()) {
    demoUpdateReservation(reservation.id, patch);
    return { ok: true, reservationId: reservation.id };
  }

  const supabase = createAdminClient();
  await supabase
    .from("reservations")
    .update({
      payment_status: "paid",
      status: patch.status,
      gotab_tab_uuid: tabUuid,
      gotab_sync_status: patch.gotabSyncStatus,
      gotab_last_sync_at: patch.gotabLastSyncAt,
    })
    .eq("id", reservation.id);

  return { ok: true, reservationId: reservation.id };
}

export async function processGoTabWebhook(
  payload: GoTabWebhookPayload,
): Promise<{ action: string; detail?: string }> {
  const type = payload.type;
  const tabUuid =
    payload.targetUuid ||
    (typeof payload.data?.tabUuid === "string" ? payload.data.tabUuid : null);

  if (type === "CLOSE_TAB" && tabUuid) {
    const result = await markPaidByTabUuid(tabUuid);
    if (result.ok) {
      return { action: "marked_paid", detail: result.reservationId };
    }
    const day = new Date().toISOString().slice(0, 10);
    await syncGoTabForDay(day);
    return { action: "close_tab_sync_day", detail: result.reason };
  }

  if (
    (type === "ORDER_PLACED" || type === "ITEM_ADDED" || type === "OPEN_TAB") &&
    tabUuid
  ) {
    const day = new Date().toISOString().slice(0, 10);
    await syncGoTabForDay(day);
    return { action: "sync_day", detail: day };
  }

  return { action: "ignored", detail: type };
}
