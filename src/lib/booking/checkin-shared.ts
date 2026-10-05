import type {
  PaymentStatus,
  ReservationStatus,
} from "@/lib/types/reservation";
import { singaEarliestCheckInAt } from "@/lib/reservations/codes";
import { formatVenueTime } from "@/lib/venue-time";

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

export function kioskWaitingLabel(
  match: KioskReservationMatch,
  nowMs: number,
): string {
  if (match.canCheckIn) return "Start my room";
  if (!match.reason.startsWith("Check in from ")) return match.reason;

  const earliestMs = singaEarliestCheckInAt(match.startsAt).getTime();
  const waitMs = earliestMs - nowMs;
  if (waitMs <= 0) return "Check-in is opening now";

  const waitMinutes = Math.ceil(waitMs / 60_000);
  if (waitMinutes <= 5) {
    return `You have ${waitMinutes} more minute${waitMinutes === 1 ? "" : "s"} until you can check in`;
  }
  return `You can check in at ${formatVenueTime(new Date(earliestMs))}`;
}
