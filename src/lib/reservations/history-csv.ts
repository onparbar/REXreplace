import { bookingHistoryOriginNotes } from "@/lib/reservations/booking-origin";
import {
  bookingHistorySourceLabel,
  historyDateForReservation,
  historyWeekdayForDate,
  legacyRexVipSelectionLabel,
  sortReservationsForHistory,
  type BookingHistoryDateBasis,
} from "@/lib/reservations/history";
import type { Reservation } from "@/lib/types/reservation";

type BookingHistoryCsvOptions = {
  basis: BookingHistoryDateBasis;
  from: string;
  to: string;
};

const CSV_HEADERS = [
  "Range Basis",
  "Range Start",
  "Range End",
  "History Date",
  "History Weekday",
  "Booked At",
  "Reservation Start",
  "Reservation End",
  "Duration Minutes",
  "Guest Name",
  "Guest Email",
  "Guest Phone",
  "Confirmation Code",
  "Room Code",
  "Room Name",
  "Booking Type",
  "Party Size",
  "Price USD",
  "Payment Status",
  "Reservation Status",
  "Source",
  "Booking Origin",
  "VIP Add-on",
  "VIP Booking Kind",
  "Entered By Employee",
  "GoTab Reference",
  "GoTab Tab UUID",
  "GoTab Deposit Tab UUID",
  "GoTab Last Sync At",
  "GoTab Sync Status",
  "Notes",
  "Reservation ID",
  "Updated At",
] as const;

function csvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildBookingHistoryCsv(
  reservations: Reservation[],
  { basis, from, to }: BookingHistoryCsvOptions,
): string {
  const rangeBasis = basis === "created" ? "Date booked" : "Reservation date";
  const rows = sortReservationsForHistory(reservations, basis).map(
    (reservation) => {
      const historyDate = historyDateForReservation(reservation, basis);
      const vipAddon =
        legacyRexVipSelectionLabel(reservation) ?? reservation.vipAddon ?? "";

      return [
        rangeBasis,
        from,
        to,
        historyDate,
        historyWeekdayForDate(historyDate).label,
        reservation.createdAt,
        reservation.startsAt,
        reservation.endsAt,
        reservation.durationMinutes,
        reservation.guestName,
        reservation.guestEmail,
        reservation.guestPhone,
        reservation.confirmationCode,
        reservation.resourceCode,
        reservation.resourceName,
        reservation.bookingType,
        reservation.partySize,
        (reservation.priceCents / 100).toFixed(2),
        reservation.paymentStatus,
        reservation.status,
        bookingHistorySourceLabel(reservation),
        bookingHistoryOriginNotes(reservation).join("; "),
        vipAddon,
        reservation.vipBookingKind,
        reservation.enteredByEmployeeName,
        reservation.gotabReference,
        reservation.gotabTabUuid,
        reservation.gotabDepositTabUuid,
        reservation.gotabLastSyncAt,
        reservation.gotabSyncStatus,
        reservation.notes,
        reservation.id,
        reservation.updatedAt,
      ];
    },
  );

  return [CSV_HEADERS, ...rows]
    .map((row) => row.map((value) => csvCell(value)).join(","))
    .join("\r\n");
}

export function bookingHistoryCsvFilename(
  basis: BookingHistoryDateBasis,
  from: string,
  to: string,
): string {
  const basisLabel = basis === "created" ? "date-booked" : "reservation-date";
  return `on-par-bookings-${basisLabel}-${from}-to-${to}.csv`;
}
