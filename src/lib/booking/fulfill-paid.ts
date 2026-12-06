import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { finalizePaidReplacementAtomically } from "@/lib/supabase/atomic-reservations";
import { sendBookingConfirmationEmail } from "@/lib/email/send";
import { notifyOwnerOfPaidBooking } from "@/lib/booking/owner-booking-notification";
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
  buildKioskExtensionPaidSms,
  buildRoomStartedSms,
} from "@/lib/sms/messages";
import { sendSms } from "@/lib/sms/twilio";
import type { Reservation } from "@/lib/types/reservation";
import { finalizePaidKioskExtension } from "@/lib/booking/kiosk-extension-fulfillment";
import { finalizeReservationDayExtension, RESERVATION_DAY_SESSION } from "@/lib/booking/reservation-day-extension";
import { recordPaidConfirmationSent } from "@/lib/booking/reservation-day-reminders";
import {
  isCompletedKioskExtension,
  parsePendingKioskExtension,
} from "@/lib/reservations/kiosk-extension-metadata";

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
  modification: NonNullable<ReturnType<typeof parsePendingModification>>,
): Promise<{ reservation: Reservation; finalized: boolean }> {
  const replacesReservationId = modification.replacesReservationId;
  const modificationKind = modification.modificationKind ?? "reservation_change";
  const note = completedModificationNote(
    modificationKind === "vip_addons"
      ? reservation.id
      : replacesReservationId,
    modification.previousNotes,
  );
  if (!isSupabaseConfigured()) {
    if (modificationKind === "vip_addons") {
      const updated = demoUpdateReservation(reservation.id, {
        vipAddon: modification.nextVipAddon,
        priceCents: modification.nextTotalCents,
        notes: modification.previousNotes ?? null,
        gotabSyncStatus: "modification_paid",
      });
      if (!updated) throw new Error("VIP reservation not found");
      return { reservation: updated, finalized: true };
    }
    demoDeleteReservation(replacesReservationId);
    return {
      reservation:
        demoUpdateReservation(reservation.id, {
          notes: note,
          gotabSyncStatus: "modification_paid",
        }) ?? reservation,
      finalized: true,
    };
  }

  const supabase = createAdminClient();
  if (modificationKind === "vip_addons") {
    const { data, error } = await supabase
      .from("reservations")
      .update({
        vip_addon: modification.nextVipAddon,
        price_cents: modification.nextTotalCents,
        notes: modification.previousNotes ?? null,
        gotab_sync_status: "modification_paid",
      })
      .eq("id", reservation.id)
      .eq("notes", reservation.notes ?? "")
      .select("*")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (data) {
      return {
        reservation: rowToReservation(data as ReservationRow),
        finalized: true,
      };
    }
    const latest = await loadReservation(reservation.id);
    if (
      latest &&
      !parsePendingModification(latest.notes) &&
      latest.vipAddon === modification.nextVipAddon &&
      latest.priceCents === modification.nextTotalCents
    ) {
      return { reservation: latest, finalized: false };
    }
    throw new Error("VIP add-on payment could not be applied");
  }
  const data = await finalizePaidReplacementAtomically(
    supabase,
    reservation.id,
    replacesReservationId,
    note,
  );
  return { reservation: rowToReservation(data), finalized: true };
}

/** After GoTab payment - receipt SMS. */
export async function notifyBookingPaid(
  reservationId: string,
  requestOrigin?: string,
): Promise<void> {
  const reservation = await loadReservation(reservationId);
  if (!reservation) return;

  if (
    isCompletedModification(reservation.notes) ||
    isCompletedKioskExtension(reservation.notes)
  ) {
    return;
  }
  const kioskExtension = parsePendingKioskExtension(reservation.notes);
  if (kioskExtension) {
    if (kioskExtension.sourceSessionId === RESERVATION_DAY_SESSION) {
      await finalizeReservationDayExtension(reservation);
      return;
    }
    const result = await finalizePaidKioskExtension(
      { ...reservation, paymentStatus: "paid", status: "confirmed" },
      kioskExtension,
    );
    if (result.source.guestPhone) {
      await sendSms(
        result.source.guestPhone,
        buildKioskExtensionPaidSms(
          result.source,
          kioskExtension.durationMinutes,
        ),
      );
    }
    return;
  }
  const modification = parsePendingModification(reservation.notes);
  if (modification) {
    const result = await finalizePaidModification(
      { ...reservation, paymentStatus: "paid", status: "confirmed" },
      modification,
    );
    if (!result.finalized) return;
    const updated = result.reservation;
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

  const paidReservation: Reservation = {
    ...reservation,
    paymentStatus: "paid",
    status: "confirmed",
  };
  await Promise.all([
    reservation.guestPhone
      ? sendSms(
          reservation.guestPhone,
          buildPaidBookingSms(paidReservation, requestOrigin),
        ).then(async sent => {
          if (sent && isSupabaseConfigured()) {
            try { await recordPaidConfirmationSent(reservation.id); }
            catch { console.error("[day-reminder] Confirmation receipt could not be recorded"); }
          }
          return sent;
        })
      : Promise.resolve(false),
    notifyOwnerOfPaidBooking({
      reservation: paidReservation,
      appOrigin: requestOrigin,
    }).catch((error) => {
      console.error("[email] Paid booking owner alert failed unexpectedly", {
        reason: error instanceof Error ? error.message : "notification_failed",
      });
      return { status: "failed" as const, reason: "notification_failed" };
    }),
  ]);
}

/** After self check-in, confirm that the guest started only the reserved room. */
export async function notifyRoomStarted(
  reservation: Reservation,
): Promise<boolean> {
  if (!reservation.guestPhone) return false;
  return sendSms(
    reservation.guestPhone,
    buildRoomStartedSms(reservation),
  );
}

export async function markReservationPaid(
  reservationId: string,
  patch: {
    gotabTabUuid?: string;
    gotabSyncStatus?: string;
  },
): Promise<Reservation | null> {
  const current = await loadReservation(reservationId);
  if (!current || current.status === "cancelled") return null;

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
    .neq("status", "cancelled")
    .select("*")
    .maybeSingle();

  return data ? rowToReservation(data as ReservationRow) : null;
}
