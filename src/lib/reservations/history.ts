import {
  isRexHistoryReservation,
  type BookingHistoryReservation,
} from "@/lib/types/booking-history";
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

export type BookingHistoryDayGroup<R = BookingHistoryReservation> = {
  date: string;
  reservations: R[];
};

export type BookingHistoryWeekdayKey =
  | "monday"
  | "tuesday"
  | "wednesday"
  | "thursday"
  | "friday"
  | "saturday"
  | "sunday";

export type BookingHistoryWeekdayGroup<R = BookingHistoryReservation> = {
  key: BookingHistoryWeekdayKey;
  label: string;
  dates: string[];
  reservations: R[];
};

export type HistoryPerformanceInput = {
  key: string;
  label: string;
  count: number;
  opportunities: number;
  hours: number;
  revenueCents: number;
  missingDurationCount?: number;
};

export type HistoryPerformanceMetric = HistoryPerformanceInput & {
  rate: number;
  sharePercent: number;
  comparisonPercent: number | null;
};

const HISTORY_WEEKDAYS: Array<{
  key: BookingHistoryWeekdayKey;
  label: string;
}> = [
  { key: "monday", label: "Monday" },
  { key: "tuesday", label: "Tuesday" },
  { key: "wednesday", label: "Wednesday" },
  { key: "thursday", label: "Thursday" },
  { key: "friday", label: "Friday" },
  { key: "saturday", label: "Saturday" },
  { key: "sunday", label: "Sunday" },
];

function nextCalendarDay(dayIso: string): string {
  const date = new Date(`${dayIso}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export function historyWeekdayForDate(
  dayIso: string,
): { key: BookingHistoryWeekdayKey; label: string } {
  const dayOfWeek = new Date(`${dayIso}T12:00:00.000Z`).getUTCDay();
  const mondayFirstIndex = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
  return HISTORY_WEEKDAYS[mondayFirstIndex];
}

export function historyDateForReservation(
  reservation: BookingHistoryReservation,
  basis: BookingHistoryDateBasis,
): string {
  if (isRexHistoryReservation(reservation)) {
    return basis === "created"
      ? reservation.rexArchive.createdDay
      : reservation.rexArchive.reservationDay;
  }
  return basis === "created"
    ? reservationDayInVenue(reservation.createdAt)
    : operatingDayInVenue(reservation.startsAt);
}

export function filterReservationsByHistoryRange<R extends BookingHistoryReservation>(
  reservations: R[],
  from: string,
  to: string,
  basis: BookingHistoryDateBasis,
): R[] {
  return reservations.filter((reservation) => {
    const date = historyDateForReservation(reservation, basis);
    return date >= from && date <= to;
  });
}

export function sortReservationsForHistory<R extends BookingHistoryReservation>(
  reservations: R[],
  basis: BookingHistoryDateBasis,
): R[] {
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

export function groupReservationsByHistoryDay<R extends BookingHistoryReservation>(
  reservations: R[],
  from: string,
  to: string,
  basis: BookingHistoryDateBasis,
): BookingHistoryDayGroup<R>[] {
  if (from > to) return [];

  const reservationsByDay = new Map<string, R[]>();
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

  const groups: BookingHistoryDayGroup<R>[] = [];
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

export function groupReservationsByHistoryWeekday<R extends BookingHistoryReservation>(
  reservations: R[],
  from: string,
  to: string,
  basis: BookingHistoryDateBasis,
): BookingHistoryWeekdayGroup<R>[] {
  const groups = HISTORY_WEEKDAYS.map((weekday) => ({
    ...weekday,
    dates: [] as string[],
    reservations: [] as R[],
  }));
  if (from > to) return groups;

  let day = from;
  while (day <= to) {
    const weekday = historyWeekdayForDate(day);
    groups.find((group) => group.key === weekday.key)?.dates.push(day);
    day = nextCalendarDay(day);
  }

  for (const reservation of reservations) {
    const historyDay = historyDateForReservation(reservation, basis);
    if (historyDay < from || historyDay > to) continue;
    const weekday = historyWeekdayForDate(historyDay);
    groups
      .find((group) => group.key === weekday.key)
      ?.reservations.push(reservation);
  }

  return groups.map((group) => ({
    ...group,
    reservations: sortReservationsForHistory(group.reservations, basis),
  }));
}

export function buildHistoryPerformanceMetrics(
  inputs: HistoryPerformanceInput[],
): HistoryPerformanceMetric[] {
  const totalCount = inputs.reduce((sum, input) => sum + input.count, 0);
  const totalOpportunities = inputs.reduce(
    (sum, input) => sum + input.opportunities,
    0,
  );

  return inputs.map((input) => {
    const rate =
      input.opportunities > 0 ? input.count / input.opportunities : 0;
    const otherOpportunities = totalOpportunities - input.opportunities;
    const otherCount = totalCount - input.count;
    const restRate =
      otherOpportunities > 0 ? otherCount / otherOpportunities : 0;
    const comparisonPercent =
      restRate > 0
        ? ((rate - restRate) / restRate) * 100
        : rate > 0
          ? null
          : 0;

    return {
      ...input,
      rate,
      sharePercent: totalCount > 0 ? (input.count / totalCount) * 100 : 0,
      comparisonPercent,
    };
  });
}

export function isHistoricalBooking(reservation: BookingHistoryReservation): boolean {
  return (
    reservation.paymentStatus === "paid" &&
    reservation.status !== "cancelled" &&
    !isCompletedKioskExtension(reservation.notes)
  );
}

export function bookingHistorySource(
  reservation: BookingHistoryReservation,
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

  if (isRexHistoryReservation(reservation) || syncStatus === "rex_imported" || gotabReference.startsWith("rex:")) {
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
  reservation: BookingHistoryReservation,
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

export function filterSalesHistoryReservations<R extends BookingHistoryReservation>(
  reservations: R[],
  includeRex = false,
): R[] {
  return reservations.filter((reservation) => {
    const source = bookingHistorySource(reservation);
    return source === "gotab" || source === "staff" || (includeRex && source === "rex");
  });
}

/**
 * Staff-added VIP sections are operational/event holds, not customer sales.
 * Keep them available for audits and scheduling while omitting them from the
 * historical weekday and room performance rollups.
 */
export function isStaffAddedVipHistoryBlock(
  reservation: BookingHistoryReservation,
): boolean {
  if (reservation.bookingType !== "vip") return false;

  const source = bookingHistorySource(reservation);
  if (source === "gotab" || source === "rex") return false;

  const syncStatus = reservation.gotabSyncStatus?.toLowerCase() ?? "";
  const notes = reservation.notes?.toLowerCase() ?? "";
  return (
    source === "staff" ||
    source === "event" ||
    syncStatus === "staff_payment_confirmed" ||
    syncStatus === "staff_event_booking" ||
    notes.startsWith("walk-in (staff)") ||
    notes.startsWith("event booking (staff)") ||
    Boolean(reservation.enteredByEmployeeName)
  );
}

export function filterHistoricalRollupReservations<R extends BookingHistoryReservation>(
  reservations: R[],
): R[] {
  return reservations.filter(
    (reservation) => !isStaffAddedVipHistoryBlock(reservation),
  );
}

/** VIP reservations imported from REX predate the current $500 package. */
export function isLegacyRexVipBooking(
  reservation: BookingHistoryReservation,
): boolean {
  return (
    reservation.bookingType === "vip" &&
    bookingHistorySource(reservation) === "rex"
  );
}

export function legacyRexVipSelectionLabel(
  reservation: BookingHistoryReservation,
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

export function filterBookingHistoryView<R extends BookingHistoryReservation>(
  reservations: R[],
  view: BookingHistoryView,
): R[] {
  if (view === "all") return reservations;
  return reservations.filter((reservation) =>
    view === "bookings"
      ? isHistoricalBooking(reservation)
      : !isHistoricalBooking(reservation),
  );
}

export function latestPaidBooking<R extends BookingHistoryReservation>(
  reservations: R[],
): R | null {
  return (
    sortReservationsForHistory(
      filterSalesHistoryReservations(reservations),
      "created",
    )[0] ?? null
  );
}
