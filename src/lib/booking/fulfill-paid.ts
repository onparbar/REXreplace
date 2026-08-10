import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendBookingConfirmationEmail } from "@/lib/email/send";
import {
  demoDeleteReservation,
  demoGetReservation,
  demoUpdateReservation,
} from "@/lib/reservations/demo-store";
import {
  completedModificationNote,
  isCompletedModification,
  parsePendingModification,
} from "@/lib/reservations/modification-metadata";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import {
  buildModifiedBookingSms,
  buildPaidBookingSms,
  buildRoomCodeSms,
} from "@/lib/sms/messages";
import { sendSms } from "@/lib/sms/twilio";
import type { Reservation } from "@/lib/types/reservation";

async function loadReservation(id: string): Promise<Reservation | null> {
  if (!isSupabaseConfigured()) {
    return demoGetReservation(id);
  }
  const supabase = createAdminClient();
  const { data } = await supabase
    .from("reservations")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  return data ? rowToReservation(data as ReservationRow) : null;
}

async function finalizePaidModification(
  reservation: Reservation,
  replacesReservationId: string,
): Promise<Reservation> {
  const note = completedModificationNote(replacesReservationId);
  if (!isSupabaseConfigured()) {
    demoDeleteReservation(replacesReservationId);
    return demoUpdateReservation(reservation.id, {
      notes: note,
      gotabSyncStatus: "modification_paid",
    }) ?? reservation;
  }

  const supabase = createAdminClient();
  const { error: deleteError } = await supabase
    .from("reservations")
    .delete()
    .eq("id", replacesReservationId);
  if (deleteError) throw new Error(deleteError.message);

  const { data, error } = await supabase
    .from("reservations")
    .update({
      notes: note,
      gotab_sync_status: "modification_paid",
    })
    .eq("id", reservation.id)
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return rowToReservation(data as ReservationRow);
}

/** After GoTab payment - receipt SMS. */
export async function notifyBookingPaid(
  reservationId: string,
  requestOrigin?: string,
): Promise<void> {
  const reservation = await loadReservation(reservationId);
  if (!reservation) return;

  if (isCompletedModification(reservation.notes)) return;
  const modification = parsePendingModification(reservation.notes);
  if (modification) {
    const updated = await finalizePaidModification(
      { ...reservation, paymentStatus: "paid", status: "confirmed" },
      modification.replacesReservationId,
    );
    await Promise.all([
      updated.guestPhone
        ? sendSms(
            updated.guestPhone,
            buildModifiedBookingSms(updated, requestOrigin),
          )
        : Promise.resolve(false),
      sendBookingConfirmationEmail({
        reservation: updated,
        appOrigin: requestOrigin,
      }),
    ]);
    return;
  }

  if (reservation.guestPhone) {
    await sendSms(
      reservation.guestPhone,
      buildPaidBookingSms(
        { ...reservation, paymentStatus: "paid", status: "confirmed" },
        requestOrigin,
      ),
    );
  }
}

/** After karaoke check-in - text the room iPad PIN (remaining time). */
export async function notifyRoomCode(
  reservation: Reservation,
  sessionCode: string,
  remainingMinutes: number,
): Promise<boolean> {
  if (!reservation.guestPhone) return false;
  return sendSms(
    reservation.guestPhone,
    buildRoomCodeSms(reservation, sessionCode, remainingMinutes),
  );
}

export async function markReservationPaid(
  reservationId: string,
  patch: {
    gotabTabUuid?: string;
    gotabSyncStatus?: string;
  },
): Promise<Reservation | null> {
  const statusPatch = {
    paymentStatus: "paid" as const,
    status: "confirmed" as const,
    gotabTabUuid: patch.gotabTabUuid,
    gotabSyncStatus: patch.gotabSyncStatus ?? "webhook_paid",
    gotabLastSyncAt: new Date().toISOString(),
  };

  if (!isSupabaseConfigured()) {
    return (
      demoUpdateReservation(reservationId, statusPatch) ??
      demoGetReservation(reservationId)
    );
  }

  const supabase = createAdminClient();
  const { data } = await supabase
    .from("reservations")
    .update({
      payment_status: "paid",
      status: "confirmed",
      gotab_tab_uuid: patch.gotabTabUuid ?? null,
      gotab_sync_status: statusPatch.gotabSyncStatus,
      gotab_last_sync_at: statusPatch.gotabLastSyncAt,
    })
    .eq("id", reservationId)
    .select("*")
    .single();

  return data ? rowToReservation(data as ReservationRow) : null;
}
