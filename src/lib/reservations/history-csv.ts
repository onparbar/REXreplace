import { bookingHistoryOriginNotes } from "@/lib/reservations/booking-origin";
import {
  bookingHistorySourceLabel,
  historyDateForReservation,
  historyWeekdayForDate,
  legacyRexVipSelectionLabel,
  sortReservationsForHistory,
  type BookingHistoryDateBasis,
} from "@/lib/reservations/history";
import { isRexHistoryReservation, type BookingHistoryReservation } from "@/lib/types/booking-history";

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
  "REX Original Status",
  "REX Payment Method",
  "REX Total Paid USD",
  "REX Refunds USD",
  "REX Balance Due USD",
  "REX Email Match Basis",
  "REX Package",
  "REX Add-on Items",
  "REX Additional Activities",
  "REX Source Row Count",
  "REX Original Export JSON",
] as const;

function csvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildBookingHistoryCsv(
  reservations: BookingHistoryReservation[],
  { basis, from, to }: BookingHistoryCsvOptions,
): string {
  const rangeBasis = basis === "created" ? "Date booked" : "Reservation date";
  const rows = sortReservationsForHistory(reservations, basis).map(
    (reservation) => {
      const historyDate = historyDateForReservation(reservation, basis);
      const vipAddon =
        legacyRexVipSelectionLabel(reservation) ?? reservation.vipAddon ?? "";
      const archive = isRexHistoryReservation(reservation) ? reservation.rexArchive : null;
      const original = archive?.sourceRecords[0];
      const money = (cents: number | null | undefined) => cents == null ? "" : (cents / 100).toFixed(2);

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
        archive?.sourceStatus,
        archive?.paymentMethod,
        money(archive?.totalPaidCents),
        money(archive?.refundsCents),
        money(archive?.balanceDueCents),
        original?.["Email Match Basis"],
        original?.["Package Name"],
        original?.["Add-On Items"],
        original?.["Additional Activities"],
        archive?.sourceRecords.length,
        archive ? JSON.stringify(archive.sourceRecords) : "",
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
