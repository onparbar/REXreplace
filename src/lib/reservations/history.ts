import type { Reservation } from "@/lib/types/reservation";
import {
  operatingDayInVenue,
  reservationDayInVenue,
} from "@/lib/venue-time";
import { isCompletedKioskExtension } from "@/lib/reservations/kiosk-extension-metadata";

export type BookingHistoryDateBasis = "reservation" | "created";
export type BookingHistoryView = "bookings" | "attempts" | "all";
export type BookingHistorySource =
  | "gotab"
  | "rex"
  | "staff"
  | "event"
  | "checkout"
  | "cancelled"
  | "other";

export type BookingHistoryDayGroup = {
  date: string;
  reservations: Reservation[];
};

function nextCalendarDay(dayIso: string): string {
  const date = new Date(`${dayIso}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export function historyDateForReservation(
  reservation: Reservation,
  basis: BookingHistoryDateBasis,
): string {
  return basis === "created"
    ? reservationDayInVenue(reservation.createdAt)
    : operatingDayInVenue(reservation.startsAt);
}

export function filterReservationsByHistoryRange(
  reservations: Reservation[],
  from: string,
  to: string,
  basis: BookingHistoryDateBasis,
): Reservation[] {
  return reservations.filter((reservation) => {
    const date = historyDateForReservation(reservation, basis);
    return date >= from && date <= to;
  });
}

export function sortReservationsForHistory(
  reservations: Reservation[],
  basis: BookingHistoryDateBasis,
): Reservation[] {
  return [...reservations].sort((a, b) => {
    if (basis === "created") {
      return (
        b.createdAt.localeCompare(a.createdAt) ||
        b.updatedAt.localeCompare(a.updatedAt) ||
        b.startsAt.localeCompare(a.startsAt)
      );
    }
    return a.startsAt.localeCompare(b.startsAt);
  });
}

export function groupReservationsByHistoryDay(
  reservations: Reservation[],
  from: string,
  to: string,
  basis: BookingHistoryDateBasis,
): BookingHistoryDayGroup[] {
  if (from > to) return [];

  const reservationsByDay = new Map<string, Reservation[]>();
  for (const reservation of reservations) {
    const day = historyDateForReservation(reservation, basis);
    if (day < from || day > to) continue;
    const existing = reservationsByDay.get(day);
    if (existing) {
      existing.push(reservation);
    } else {
      reservationsByDay.set(day, [reservation]);
    }
  }

  const groups: BookingHistoryDayGroup[] = [];
  let day = from;
  while (day <= to) {
    groups.push({
      date: day,
      reservations: sortReservationsForHistory(
        reservationsByDay.get(day) ?? [],
        basis,
      ),
    });
    day = nextCalendarDay(day);
  }

  return groups;
}

export function isHistoricalBooking(reservation: Reservation): boolean {
  return (
    reservation.paymentStatus === "paid" &&
    reservation.status !== "cancelled" &&
    !isCompletedKioskExtension(reservation.notes)
  );
}

export function bookingHistorySource(
  reservation: Reservation,
): BookingHistorySource {
  const syncStatus = reservation.gotabSyncStatus?.toLowerCase() ?? "";
  const gotabReference = reservation.gotabReference?.toLowerCase() ?? "";
  const notes = reservation.notes?.toLowerCase() ?? "";

  if (!isHistoricalBooking(reservation)) {
    if (
      reservation.paymentStatus === "pending" &&
      (reservation.gotabTabUuid ||
        syncStatus.includes("checkout") ||
        gotabReference.includes("gotab"))
    ) {
      return "checkout";
    }
    return "cancelled";
  }

  if (syncStatus === "rex_imported" || gotabReference.startsWith("rex:")) {
    return "rex";
  }
  if (
    syncStatus === "staff_event_booking" ||
    notes.startsWith("event booking (staff)")
  ) {
    return "event";
  }
  if (
    syncStatus === "staff_payment_confirmed" ||
    notes.startsWith("walk-in (staff)") ||
    reservation.guestName.startsWith("Room Deck -")
  ) {
    return "staff";
  }
  if (reservation.gotabTabUuid) return "gotab";
  return "other";
}

export function bookingHistorySourceLabel(
  reservation: Reservation,
): string {
  const source = bookingHistorySource(reservation);
  if (source === "gotab") return "GoTab paid";
  if (source === "rex") return "REX import";
  if (source === "staff") return "Staff entered";
  if (source === "event") return "Event booking";
  if (source === "checkout") {
    return reservation.status === "cancelled"
      ? "Expired checkout"
      : "Checkout pending";
  }
  if (source === "cancelled") return "Cancelled";
  return "Paid - unlinked";
}

/** VIP reservations imported from REX predate the current $500 package. */
export function isLegacyRexVipBooking(
  reservation: Reservation,
): boolean {
  return (
    reservation.bookingType === "vip" &&
    bookingHistorySource(reservation) === "rex"
  );
}

export function legacyRexVipSelectionLabel(
  reservation: Reservation,
): string | null {
  if (!isLegacyRexVipBooking(reservation)) return null;
  if (reservation.vipAddon === "drink_card") {
    return "$150 prepaid drink card";
  }
  if (reservation.vipAddon === "mini_golf_tokens") {
    return "16 mini golf tokens";
  }
  return null;
}

export function filterBookingHistoryView(
  reservations: Reservation[],
  view: BookingHistoryView,
): Reservation[] {
  if (view === "all") return reservations;
  return reservations.filter((reservation) =>
    view === "bookings"
      ? isHistoricalBooking(reservation)
      : !isHistoricalBooking(reservation),
  );
}

export function latestPaidBooking(
  reservations: Reservation[],
): Reservation | null {
  return (
    sortReservationsForHistory(
      reservations.filter(
        (reservation) => isHistoricalBooking(reservation),
      ),
      "created",
    )[0] ?? null
  );
}
