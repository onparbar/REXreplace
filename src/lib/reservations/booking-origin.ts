import type { Reservation } from "@/lib/types/reservation";
import { isCompletedKioskExtension } from "@/lib/reservations/kiosk-extension-metadata";

export const KIOSK_BOOKING_ORIGIN_MARKER =
  "BOOKING_ORIGIN:checkin_kiosk";

export function hasKioskBookingOrigin(
  notes: string | null | undefined,
): boolean {
  return Boolean(notes?.includes(KIOSK_BOOKING_ORIGIN_MARKER));
}

export function checkoutReservationNotes(
  notes: string | null | undefined,
  sendPaymentLinkSms: boolean | undefined,
): string | null {
  if (notes !== undefined && notes !== null) return notes;
  return sendPaymentLinkSms ? KIOSK_BOOKING_ORIGIN_MARKER : null;
}

export function bookingHistoryOriginNotes(
  reservation: Pick<Reservation, "notes" | "gotabSyncStatus">,
): string[] {
  const labels: string[] = [];

  if (hasKioskBookingOrigin(reservation.notes)) {
    labels.push("Booked at kiosk");
  }

  if (
    reservation.gotabSyncStatus?.toLowerCase().startsWith("kiosk_extension:")
  ) {
    labels.push("Time added at kiosk");
  } else if (isCompletedKioskExtension(reservation.notes)) {
    labels.push("Kiosk add-time checkout");
  }

  return labels;
}
