import type { Reservation } from "./reservation";

export type RexArchiveMetadata = {
  reservationNumber: string;
  reservationDay: string;
  createdDay: string;
  sourceStatus: string;
  paymentMethod: string | null;
  totalPaidCents: number | null;
  refundsCents: number | null;
  balanceDueCents: number | null;
  netRevenueCents: number | null;
  grandTotalCents: number | null;
  eligibleForHistory: boolean;
  importedAt: string;
  sourceRecords: Record<string, string>[];
};

/** Archive entries are read-only and never enter the operational booking table. */
export type RexHistoryReservation = Omit<
  Reservation,
  "endsAt" | "durationMinutes"
> & {
  endsAt: string | null;
  durationMinutes: number | null;
  rexArchive: RexArchiveMetadata;
};

export type BookingHistoryReservation = Reservation | RexHistoryReservation;

export function isRexHistoryReservation(
  reservation: BookingHistoryReservation,
): reservation is RexHistoryReservation {
  return "rexArchive" in reservation;
}
