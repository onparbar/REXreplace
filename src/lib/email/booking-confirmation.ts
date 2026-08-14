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
  appOrigin?: string;
};

export function buildBookingConfirmationEmail(input: BookingEmailInput): {
  subject: string;
  text: string;
  html: string;
} {
  const { reservation, payUrl } = input;
  const when = format(parseISO(reservation.startsAt), "EEEE, MMMM d, yyyy");
  const time = formatTimeRange(reservation.startsAt, reservation.endsAt);
  const duration =
    reservation.durationMinutes % 60 === 0
      ? `${reservation.durationMinutes / 60} hour${reservation.durationMinutes === 60 ? "" : "s"}`
      : `${reservation.durationMinutes} minutes`;
  const paymentLabel = reservation.paymentStatus.replace(/_/g, " ");
  const isVip = reservation.bookingType === "vip";
  const modifyUrl = buildReservationModifyUrl(
    reservation,
    input.appOrigin,
  );
  const subject = `Your ${reservation.resourceName} booking · ${reservation.confirmationCode}`;

  const singaBlock =
    reservation.bookingType === "karaoke"
      ? "After payment, you'll get a text with check-in instructions. At karaoke, enter your booking phone number on the kiosk up to 5 minutes before your reservation, then tap Start my room. You will start only your reserved room. It ends at the scheduled reservation end time, so checking in early does not extend it and late arrivals receive only the time remaining.\n"
      : "";

  const payBlock = payUrl
    ? `Complete payment: ${payUrl}\n`
    : "";
  const modifyBlock = modifyUrl
    ? isVip
      ? `More than 24 hours before your start time, you may add items to your VIP package. Existing items cannot be removed, and the VIP section, date, and time cannot be changed. Add to your package: ${modifyUrl}\n`
      : `Changes must be made at least 24 hours before your scheduled start time. Modify your reservation: ${modifyUrl}\n`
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
    reservation.bookingType === "karaoke"
      ? `Karaoke FAQ: ${ON_PAR_KARAOKE_FAQ_URL}`
      : "",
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
          ? isVip
            ? `<p style="font-size:0.9rem;color:#5c6570;"><strong>VIP add-on policy:</strong> More than 24 hours before your start time, you may add items to your package. Existing items cannot be removed, and the VIP section, date, and time cannot be changed.</p><p><a href="${modifyUrl}" style="display:inline-block;background:#111827;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600;">Add to VIP package</a></p>`
            : `<p style="font-size:0.9rem;color:#5c6570;"><strong>Change policy:</strong> Changes must be made at least 24 hours before your scheduled start time.</p><p><a href="${modifyUrl}" style="display:inline-block;background:#111827;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600;">Modify reservation</a></p>`
          : ""
      }
      ${
        reservation.bookingType === "karaoke"
          ? `<p><a href="${ON_PAR_KARAOKE_FAQ_URL}" style="color:#2563eb;font-weight:600;">Karaoke FAQ</a></p>`
          : ""
      }
      ${
        reservation.bookingType === "karaoke"
          ? `<p style="margin:16px 0;padding:16px;background:#f8fafc;border-radius:12px;font-size:0.9rem;color:#5c6570;">After payment you'll get a text with your receipt. At karaoke, enter your booking phone number on the kiosk up to 5 minutes before your reservation, then tap <strong>Start my room</strong>. You will start only your reserved room. It ends at the scheduled reservation end time, so checking in early does not extend it and late arrivals receive only the time remaining.</p>`
          : ""
      }
      <p style="font-size:0.85rem;color:#5c6570;">${VENUE_ADDRESS}<br>${VENUE_PHONE}</p>
    </div>
  `;

  return { subject, text, html };
}
