import { format, parseISO } from "date-fns";
import { VENUE_ADDRESS, VENUE_NAME, VENUE_PHONE } from "@/lib/constants";
import { formatMoney, formatTimeRange } from "@/lib/format";
import type { Reservation } from "@/lib/types/reservation";

export type BookingEmailInput = {
  reservation: Reservation;
  payUrl?: string;
  singaCode?: string | null;
};

export function buildBookingConfirmationEmail(input: BookingEmailInput): {
  subject: string;
  text: string;
  html: string;
} {
  const { reservation, payUrl, singaCode } = input;
  const when = format(parseISO(reservation.startsAt), "EEEE, MMMM d, yyyy");
  const time = formatTimeRange(reservation.startsAt, reservation.endsAt);
  const subject = `Your ${reservation.resourceName} booking · ${reservation.confirmationCode}`;

  const singaBlock =
    reservation.bookingType === "karaoke"
      ? "Your karaoke room code will be provided when you check in at the front desk.\n"
      : "";

  const payBlock = payUrl
    ? `Complete payment: ${payUrl}\n`
    : "";

  const text = [
    `Hi ${reservation.guestName},`,
    "",
    `Thanks for booking at ${VENUE_NAME}!`,
    "",
    `Confirmation: ${reservation.confirmationCode}`,
    `Room: ${reservation.resourceName}`,
    `When: ${when}`,
    `Time: ${time}`,
    `Guests: ${reservation.partySize}`,
    `Total: ${formatMoney(reservation.priceCents)}`,
    "",
    payBlock,
    singaBlock,
    `${VENUE_NAME}`,
    VENUE_ADDRESS,
    VENUE_PHONE,
  ]
    .filter(Boolean)
    .join("\n");

  const html = `
    <div style="font-family: system-ui, sans-serif; max-width: 520px; color: #1a1d21;">
      <h1 style="font-size: 1.25rem;">You're booked at ${VENUE_NAME}</h1>
      <p>Hi ${reservation.guestName},</p>
      <p><strong>${reservation.confirmationCode}</strong> · ${reservation.resourceName}</p>
      <p>${when}<br>${time}<br>${reservation.partySize} guests · ${formatMoney(reservation.priceCents)}</p>
      ${
        payUrl
          ? `<p><a href="${payUrl}" style="display:inline-block;background:#2563eb;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600;">Complete payment</a></p>`
          : ""
      }
      ${
        reservation.bookingType === "karaoke"
          ? `<p style="margin:16px 0;padding:16px;background:#f8fafc;border-radius:12px;font-size:0.9rem;color:#5c6570;">Your karaoke room code will be provided at check-in. Enter it on the room iPad to start your session.</p>`
          : ""
      }
      <p style="font-size:0.85rem;color:#5c6570;">${VENUE_ADDRESS}<br>${VENUE_PHONE}</p>
    </div>
  `;

  return { subject, text, html };
}
