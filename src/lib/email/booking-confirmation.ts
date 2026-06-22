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

  const singaBlock = singaCode
    ? `Your karaoke room code: ${singaCode}\nEnter this 4-character code on the iPad when you arrive to start your session.\n`
    : reservation.bookingType === "karaoke"
      ? "Your karaoke room code will be sent in a follow-up email before your visit.\n"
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
        singaCode
          ? `<div style="margin:24px 0;padding:20px;background:#f0f9ff;border-radius:12px;text-align:center;">
              <p style="margin:0 0 8px;font-size:0.9rem;color:#5c6570;">Karaoke room code</p>
              <p style="margin:0;font-size:2rem;font-weight:700;letter-spacing:0.35em;font-family:monospace;">${singaCode}</p>
              <p style="margin:12px 0 0;font-size:0.85rem;color:#5c6570;">Enter this on the room iPad when you arrive.</p>
            </div>`
          : ""
      }
      <p style="font-size:0.85rem;color:#5c6570;">${VENUE_ADDRESS}<br>${VENUE_PHONE}</p>
    </div>
  `;

  return { subject, text, html };
}
