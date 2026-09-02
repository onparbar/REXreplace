import type {
  PaymentStatus,
  ReservationStatus,
} from "@/lib/types/reservation";

export type KioskReservationMatch = {
  id: string;
  resourceCode: string;
  resourceName: string;
  guestName: string;
  startsAt: string;
  endsAt: string;
  status: ReservationStatus;
  paymentStatus: PaymentStatus;
  durationMinutes: number;
  remainingMinutes: number;
  canCheckIn: boolean;
  reason: string;
  needsCleaning: boolean;
  cleaningDeadlineAt: string | null;
};

export function readyKioskMatches(
  matches: KioskReservationMatch[],
): KioskReservationMatch[] {
  const seenRooms = new Set<string>();
  return matches.filter((match) => {
    if (
      !match.canCheckIn ||
      match.needsCleaning ||
      match.paymentStatus !== "paid" ||
      !["confirmed", "checked_in"].includes(match.status) ||
      seenRooms.has(match.resourceCode)
    ) {
      return false;
    }
    seenRooms.add(match.resourceCode);
    return true;
  });
}
