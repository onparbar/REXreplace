import "server-only";

import {
  isPaidBookingNotificationEligible,
  type PaidBookingNotificationInput,
} from "@/lib/email/paid-booking-notification";
import { sendPaidBookingNotificationEmail } from "@/lib/email/send";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import type { Reservation } from "@/lib/types/reservation";

const EVENT_TYPE = "paid_booking_owner_email";
const RETRY_BATCH_SIZE = 25;

type DeliveryEventRow = {
  id: string;
  reservation_id: string | null;
  processed_at: string | null;
  processing_error: string | null;
};

export type OwnerBookingNotificationResult = {
  status: "sent" | "already_sent" | "skipped" | "failed";
  reason?: string;
};

export type OwnerBookingNotificationRetryResult = {
  attempted: number;
  sent: number;
  skipped: number;
  failed: number;
};

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}

async function deliveryEventId(reservationId: string): Promise<string> {
  const bytes = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`${EVENT_TYPE}:${reservationId}`),
    ),
  ).slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function sendWithoutLedger(
  input: PaidBookingNotificationInput,
): Promise<OwnerBookingNotificationResult> {
  const delivery = await sendPaidBookingNotificationEmail(input);
  return delivery.sent
    ? { status: "sent" }
    : { status: "failed", reason: delivery.reason ?? "email_send_failed" };
}

export async function notifyOwnerOfPaidBooking(
  input: PaidBookingNotificationInput,
): Promise<OwnerBookingNotificationResult> {
  if (!isPaidBookingNotificationEligible(input.reservation)) {
    return { status: "skipped", reason: "booking_not_eligible" };
  }
  if (!isSupabaseConfigured()) {
    return sendWithoutLedger(input);
  }

  const eventId = await deliveryEventId(input.reservation.id);
  const supabase = createAdminClient();
  try {
    const { data: existing, error: existingError } = await supabase
      .from("gotab_webhook_events")
      .select("id, reservation_id, processed_at, processing_error")
      .eq("id", eventId)
      .eq("event_type", EVENT_TYPE)
      .maybeSingle();
    if (existingError) throw new Error(existingError.message);
    if (existing?.processed_at && !existing.processing_error) {
      return { status: "already_sent" };
    }

    if (!existing) {
      const { error: insertError } = await supabase
        .from("gotab_webhook_events")
        .upsert(
          {
            id: eventId,
            event_type: EVENT_TYPE,
            target_uuid: input.reservation.gotabTabUuid,
            target_id: input.reservation.id,
            payload: {
              channel: "email",
              notification: "new_paid_booking",
              version: 1,
            },
            signature_valid: true,
            processed_at: null,
            processing_error: null,
            reservation_id: isUuid(input.reservation.id)
              ? input.reservation.id
              : null,
          },
          { onConflict: "id", ignoreDuplicates: true },
        );
      if (insertError) throw new Error(insertError.message);
    }
  } catch (error) {
    console.error("[email] Paid booking delivery ledger unavailable", {
      reason: error instanceof Error ? error.message : "ledger_failed",
    });
    return sendWithoutLedger(input);
  }

  const delivery = await sendPaidBookingNotificationEmail(input);
  const deliveredAt = delivery.sent ? new Date().toISOString() : null;
  const errorReason = delivery.sent
    ? null
    : delivery.reason ?? "email_send_failed";
  try {
    const { error } = await supabase
      .from("gotab_webhook_events")
      .update({
        processed_at: deliveredAt,
        processing_error: errorReason,
      })
      .eq("id", eventId)
      .eq("event_type", EVENT_TYPE);
    if (error) throw new Error(error.message);
  } catch (error) {
    console.error("[email] Paid booking delivery status could not be saved", {
      reason: error instanceof Error ? error.message : "ledger_update_failed",
    });
  }

  return delivery.sent
    ? { status: "sent" }
    : { status: "failed", reason: errorReason ?? undefined };
}

async function closeIneligibleEvent(id: string): Promise<void> {
  const { error } = await createAdminClient()
    .from("gotab_webhook_events")
    .update({
      processed_at: new Date().toISOString(),
      processing_error: "booking_no_longer_eligible",
    })
    .eq("id", id)
    .eq("event_type", EVENT_TYPE)
    .is("processed_at", null);
  if (error) throw new Error(error.message);
}

/** Retries only delivery attempts created by this feature; it never backfills old bookings. */
export async function retryPendingOwnerBookingNotifications(
  appOrigin?: string,
): Promise<OwnerBookingNotificationRetryResult> {
  const result: OwnerBookingNotificationRetryResult = {
    attempted: 0,
    sent: 0,
    skipped: 0,
    failed: 0,
  };
  if (!isSupabaseConfigured()) return result;

  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("gotab_webhook_events")
    .select("id, reservation_id, processed_at, processing_error")
    .eq("event_type", EVENT_TYPE)
    .is("processed_at", null)
    .order("created_at", { ascending: true })
    .limit(RETRY_BATCH_SIZE);
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as DeliveryEventRow[];
  const reservationIds = [
    ...new Set(
      rows
        .map((row) => row.reservation_id)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  if (!reservationIds.length) return result;

  const { data: reservationRows, error: reservationError } = await supabase
    .from("reservations")
    .select("*")
    .in("id", reservationIds);
  if (reservationError) throw new Error(reservationError.message);
  const reservations = new Map<string, Reservation>(
    ((reservationRows ?? []) as ReservationRow[]).map((row) => {
      const reservation = rowToReservation(row);
      return [reservation.id, reservation];
    }),
  );

  for (const row of rows) {
    const reservation = row.reservation_id
      ? reservations.get(row.reservation_id)
      : null;
    if (!reservation || !isPaidBookingNotificationEligible(reservation)) {
      await closeIneligibleEvent(row.id);
      result.skipped += 1;
      continue;
    }
    result.attempted += 1;
    const delivery = await notifyOwnerOfPaidBooking({ reservation, appOrigin });
    if (delivery.status === "sent" || delivery.status === "already_sent") {
      result.sent += 1;
    } else if (delivery.status === "skipped") {
      result.skipped += 1;
    } else {
      result.failed += 1;
    }
  }
  return result;
}
