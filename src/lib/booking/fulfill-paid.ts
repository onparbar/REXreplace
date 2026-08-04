import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { demoGetReservation, demoUpdateReservation } from "@/lib/reservations/demo-store";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { sendBookingConfirmationEmail } from "@/lib/email/send";
import { buildPaidBookingSms, buildRoomCodeSms } from "@/lib/sms/messages";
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

/** After GoTab payment — receipt SMS + paid confirmation email. */
export async function notifyBookingPaid(reservationId: string): Promise<void> {
  const reservation = await loadReservation(reservationId);
  if (!reservation) return;

  if (reservation.guestPhone) {
    await sendSms(reservation.guestPhone, buildPaidBookingSms(reservation));
  }

  if (reservation.guestEmail) {
    await sendBookingConfirmationEmail({
      reservation: { ...reservation, paymentStatus: "paid", status: "confirmed" },
      payUrl: undefined,
    });
  }
}

/** After karaoke check-in — text the room iPad PIN (remaining time). */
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
