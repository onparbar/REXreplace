import { format, parseISO } from "date-fns";
import { VENUE_NAME } from "@/lib/constants";
import { formatMoney, formatTimeRange } from "@/lib/format";
import type { Reservation } from "@/lib/types/reservation";

function checkInUrl(): string {
  const base =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.VERCEL_URL?.trim();
  if (base) {
    const host = base.startsWith("http") ? base : `https://${base}`;
    return `${host.replace(/\/$/, "")}/checkin`;
  }
  return "/checkin";
}

/** Sent when GoTab payment completes — booking receipt, not the room iPad PIN yet. */
export function buildPaidBookingSms(reservation: Reservation): string {
  const when = format(parseISO(reservation.startsAt), "EEE MMM d");
  const time = formatTimeRange(reservation.startsAt, reservation.endsAt);
  const checkIn = checkInUrl();

  if (reservation.bookingType === "karaoke") {
    return [
      `${VENUE_NAME}: You're booked for ${reservation.resourceName} ${when} ${time}.`,
      `Paid ${formatMoney(reservation.priceCents)}. Confirmation ${reservation.confirmationCode}.`,
      `When you arrive, check in at ${checkIn} — your room timer starts then.`,
      `Running late? You only get the time left until your slot ends.`,
      `Reply STOP to opt out.`,
    ].join(" ");
  }

  return [
    `${VENUE_NAME}: VIP booking confirmed — ${reservation.resourceName} ${when} ${time}.`,
    `Paid ${formatMoney(reservation.priceCents)}. Confirmation ${reservation.confirmationCode}.`,
    `Reply STOP to opt out.`,
  ].join(" ");
}

/** Sent at check-in with the Singa iPad PIN (remaining minutes). */
export function buildRoomCodeSms(
  reservation: Reservation,
  singaCode: string,
  remainingMinutes: number,
): string {
  const ends = format(parseISO(reservation.endsAt), "h:mm a");
  return [
    `${VENUE_NAME}: ${reservation.resourceName} is ready!`,
    `Enter ${singaCode} on the room iPad.`,
    `${remainingMinutes} min (ends ${ends}).`,
    `Confirmation ${reservation.confirmationCode}.`,
    `Reply STOP to opt out.`,
  ].join(" ");
}
