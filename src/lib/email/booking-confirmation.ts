import { format, parseISO } from "date-fns";
import { VENUE_ADDRESS, VENUE_NAME, VENUE_PHONE } from "@/lib/constants";
import { formatMoney, formatTimeRange } from "@/lib/format";
import {
  buildReservationModifyUrl,
  ON_PAR_KARAOKE_FAQ_URL,
} from "@/lib/reservations/customer-links";
import type { Reservation } from "@/lib/types/reservation";

export type BookingEmailInput = {
  reservation: Reservation;
  payUrl?: string;
  singaCode?: string | null;
  appOrigin?: string;
};

export function buildBookingConfirmationEmail(input: BookingEmailInput): {
  subject: string;
  text: string;
  html: string;
} {
  const { reservation, payUrl, singaCode } = input;
  const when = format(parseISO(reservation.startsAt), "EEEE, MMMM d, yyyy");
  const time = formatTimeRange(reservation.startsAt, reservation.endsAt);
  const duration =
    reservation.durationMinutes % 60 === 0
      ? `${reservation.durationMinutes / 60} hour${reservation.durationMinutes === 60 ? "" : "s"}`
      : `${reservation.durationMinutes} minutes`;
  const paymentLabel = reservation.paymentStatus.replace(/_/g, " ");
  const modifyUrl = buildReservationModifyUrl(
    reservation,
    input.appOrigin,
  );
  const subject = `Your ${reservation.resourceName} booking · ${reservation.confirmationCode}`;

  const singaBlock =
    reservation.bookingType === "karaoke"
      ? singaCode
        ? `Room code: ${singaCode} — enter on the room iPad when you check in.\n`
        : "After payment, you'll get a text with check-in instructions. Your room timer starts when you check in at the lobby — late arrivals only get the time left until your slot ends.\n"
      : "";

  const payBlock = payUrl
    ? `Complete payment: ${payUrl}\n`
    : "";
  const modifyBlock = modifyUrl
    ? `Modify your reservation for free: ${modifyUrl}\n`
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
    `Duration: ${duration}`,
    `Guests: ${reservation.partySize}`,
    `Total: ${formatMoney(reservation.priceCents)}`,
    `Payment status: ${paymentLabel}`,
    "",
    payBlock,
    modifyBlock,
    `Karaoke FAQ: ${ON_PAR_KARAOKE_FAQ_URL}`,
    "",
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
      <div style="margin:18px 0;padding:16px;border:1px solid #e5e7eb;border-radius:12px;background:#fafafa;">
        <p style="margin:0 0 10px;font-weight:700;">Purchase details</p>
        <p style="margin:0;line-height:1.6;">
          Room: <strong>${reservation.resourceName}</strong><br>
          Date: <strong>${when}</strong><br>
          Time: <strong>${time}</strong><br>
          Duration: <strong>${duration}</strong><br>
          Guests: <strong>${reservation.partySize}</strong><br>
          Total: <strong>${formatMoney(reservation.priceCents)}</strong><br>
          Payment: <strong style="text-transform:capitalize;">${paymentLabel}</strong>
        </p>
      </div>
      ${
        payUrl
          ? `<p><a href="${payUrl}" style="display:inline-block;background:#2563eb;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600;">Complete payment</a></p>`
          : ""
      }
      ${
        modifyUrl
          ? `<p><a href="${modifyUrl}" style="display:inline-block;background:#111827;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600;">Modify reservation for free</a></p>`
          : ""
      }
      <p><a href="${ON_PAR_KARAOKE_FAQ_URL}" style="color:#2563eb;font-weight:600;">Karaoke FAQ</a></p>
      ${
        reservation.bookingType === "karaoke"
          ? singaCode
            ? `<p style="margin:16px 0;padding:16px;background:#f0fdf4;border-radius:12px;font-size:1.1rem;text-align:center;"><strong style="font-size:1.5rem;letter-spacing:0.2em;">${singaCode}</strong><br><span style="font-size:0.85rem;color:#166534;">Enter on the room iPad</span></p>`
            : `<p style="margin:16px 0;padding:16px;background:#f8fafc;border-radius:12px;font-size:0.9rem;color:#5c6570;">After payment you'll get a text with your receipt. When you arrive, check in at the karaoke kiosk — your room timer starts then. Running late? You only get the time remaining until your slot ends.</p>`
          : ""
      }
      <p style="font-size:0.85rem;color:#5c6570;">${VENUE_ADDRESS}<br>${VENUE_PHONE}</p>
    </div>
  `;

  return { subject, text, html };
}
