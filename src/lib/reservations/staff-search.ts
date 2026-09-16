import { isCompletedKioskExtension } from "@/lib/reservations/kiosk-extension-metadata";
import type { Reservation } from "@/lib/types/reservation";

export const MIN_STAFF_SEARCH_LENGTH = 2;

function phoneDigits(value: string | null | undefined): string {
  return value?.replace(/\D/g, "") ?? "";
}

export function reservationMatchesStaffSearch(
  reservation: Pick<Reservation, "guestName" | "guestEmail" | "guestPhone" | "confirmationCode">,
  query: string,
): boolean {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return true;

  const textFields = [
    reservation.guestName,
    reservation.guestEmail,
    reservation.confirmationCode,
  ];
  if (
    textFields.some((value) => value?.toLowerCase().includes(normalized))
  ) {
    return true;
  }

  const queryDigits = phoneDigits(query);
  return (
    queryDigits.length >= MIN_STAFF_SEARCH_LENGTH &&
    phoneDigits(reservation.guestPhone).includes(queryDigits)
  );
}

export function filterFutureStaffReservations(
  reservations: Reservation[],
  query: string,
  now = new Date(),
): Reservation[] {
  const normalized = query.trim();
  if (normalized.length < MIN_STAFF_SEARCH_LENGTH) return [];

  const nowMs = now.getTime();
  return reservations
    .filter(
      (reservation) =>
        reservation.paymentStatus === "paid" &&
        !isCompletedKioskExtension(reservation.notes) &&
        new Date(reservation.startsAt).getTime() >= nowMs &&
        reservationMatchesStaffSearch(reservation, normalized),
    )
    .sort(
      (a, b) =>
        a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id),
    );
}

export function filterPastStaffReservations(
  reservations: Reservation[],
  query: string,
  now = new Date(),
): Reservation[] {
  const normalized = query.trim();
  if (normalized.length < MIN_STAFF_SEARCH_LENGTH) return [];

  const nowMs = now.getTime();
  return reservations
    .filter(
      (reservation) =>
        reservation.paymentStatus === "paid" &&
        !isCompletedKioskExtension(reservation.notes) &&
        new Date(reservation.endsAt).getTime() <= nowMs &&
        reservationMatchesStaffSearch(reservation, normalized),
    )
    .sort(
      (a, b) =>
        b.startsAt.localeCompare(a.startsAt) || a.id.localeCompare(b.id),
    );
}
