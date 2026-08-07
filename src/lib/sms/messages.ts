import { format, parseISO } from "date-fns";
import { VENUE_NAME } from "@/lib/constants";
import { formatMoney, formatTimeRange } from "@/lib/format";
import {
  buildReservationModifyUrl,
  ON_PAR_KARAOKE_FAQ_URL,
  publicAppBaseUrl,
} from "@/lib/reservations/customer-links";
import type { Reservation } from "@/lib/types/reservation";

function venueName(): string {
  return process.env.VENUE_NAME?.trim() || VENUE_NAME;
}

function checkInUrl(requestOrigin?: string): string {
  const base = publicAppBaseUrl(requestOrigin);
  return base ? `${base}/checkin` : "/checkin";
}

function bookingLine(reservation: Reservation): string {
  const when = format(parseISO(reservation.startsAt), "EEE MMM d");
  const time = formatTimeRange(reservation.startsAt, reservation.endsAt);
  return `${reservation.resourceName} ${when} ${time}`;
}

function modifyLine(
  reservation: Reservation,
  requestOrigin?: string,
): string | null {
  const modifyUrl = buildReservationModifyUrl(reservation, requestOrigin);
  return modifyUrl ? `Change time free: ${modifyUrl}.` : null;
}

/** Sent when the guest starts checkout - payment link plus reservation details. */
export function buildCheckoutBookingSms(
  reservation: Reservation,
  payUrl: string | null | undefined,
  requestOrigin?: string,
): string {
  const change = modifyLine(reservation, requestOrigin);
  const checkIn = checkInUrl(requestOrigin);

  if (reservation.bookingType === "karaoke") {
    return [
      `${venueName()}: ${bookingLine(reservation)}.`,
      `Total ${formatMoney(reservation.priceCents)}. Confirmation ${reservation.confirmationCode}.`,
      payUrl ? `Pay here: ${payUrl}.` : "Payment link is being prepared.",
      change,
      `After payment, check in with this phone at ${checkIn}.`,
      `FAQ: ${ON_PAR_KARAOKE_FAQ_URL}.`,
      `Reply STOP to opt out.`,
    ]
      .filter(Boolean)
      .join(" ");
  }

  return [
    `${venueName()}: VIP booking started - ${bookingLine(reservation)}.`,
    `Total ${formatMoney(reservation.priceCents)}. Confirmation ${reservation.confirmationCode}.`,
    payUrl ? `Pay here: ${payUrl}.` : "Payment link is being prepared.",
    change,
    `Reply STOP to opt out.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** Sent when GoTab payment completes - booking receipt, not the room iPad PIN yet. */
export function buildPaidBookingSms(
  reservation: Reservation,
  requestOrigin?: string,
): string {
  const checkIn = checkInUrl(requestOrigin);
  const change = modifyLine(reservation, requestOrigin);

  if (reservation.bookingType === "karaoke") {
    return [
      `${venueName()}: Paid booking confirmed for ${bookingLine(reservation)}.`,
      `Paid ${formatMoney(reservation.priceCents)}. Confirmation ${reservation.confirmationCode}.`,
      change,
      `When you arrive, check in with this phone at ${checkIn}. Your room timer starts then.`,
      `Running late? You only get the time left until your slot ends.`,
      `Reply STOP to opt out.`,
    ]
      .filter(Boolean)
      .join(" ");
  }

  return [
    `${venueName()}: VIP booking confirmed - ${bookingLine(reservation)}.`,
    `Paid ${formatMoney(reservation.priceCents)}. Confirmation ${reservation.confirmationCode}.`,
    change,
    `Reply STOP to opt out.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** Sent at check-in with the Singa iPad PIN (remaining minutes). */
export function buildRoomCodeSms(
  reservation: Reservation,
  singaCode: string,
  remainingMinutes: number,
): string {
  const ends = format(parseISO(reservation.endsAt), "h:mm a");
  return [
    `${venueName()}: ${reservation.resourceName} is ready!`,
    `Enter ${singaCode} on the room iPad.`,
    `${remainingMinutes} min (ends ${ends}).`,
    `Confirmation ${reservation.confirmationCode}.`,
    `Reply STOP to opt out.`,
  ].join(" ");
}
