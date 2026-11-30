import { formatMoney, formatTimeRange } from "@/lib/format";
import { partyRoomAddonLines } from "@/lib/party-room-package";
import {
  isCompletedKioskExtension,
  parsePendingKioskExtension,
} from "@/lib/reservations/kiosk-extension-metadata";
import {
  isCompletedModification,
  parsePendingModification,
} from "@/lib/reservations/modification-metadata";
import type { Reservation } from "@/lib/types/reservation";
import { parseVipPackage } from "@/lib/vip-package";
import { VENUE_TIMEZONE } from "@/lib/venue-time";

export const DEFAULT_PAID_BOOKING_NOTIFICATION_EMAIL =
  "info@onparbar.com";

export type PaidBookingNotificationInput = {
  reservation: Reservation;
  appOrigin?: string;
};

function normalized(value: string | null | undefined): string {
  return value?.trim().toLowerCase() ?? "";
}

/** Only a new, active customer booking with a verified GoTab tab qualifies. */
export function isPaidBookingNotificationEligible(
  reservation: Reservation,
): boolean {
  const syncStatus = normalized(reservation.gotabSyncStatus);
  const reference = normalized(reservation.gotabReference);
  const notes = normalized(reservation.notes);

  if (
    reservation.paymentStatus !== "paid" ||
    reservation.status === "cancelled" ||
    reservation.priceCents <= 0 ||
    !reservation.gotabTabUuid
  ) {
    return false;
  }
  if (
    syncStatus === "staff_payment_confirmed" ||
    syncStatus === "staff_event_booking" ||
    syncStatus === "rex_imported" ||
    syncStatus.includes("void") ||
    reference.startsWith("rex:") ||
    notes.startsWith("walk-in (staff)") ||
    notes.startsWith("event booking (staff)") ||
    reservation.guestName.startsWith("Room Deck -") ||
    reservation.vipBookingKind === "walk_in" ||
    reservation.vipBookingKind === "event"
  ) {
    return false;
  }
  if (
    parsePendingModification(reservation.notes) ||
    isCompletedModification(reservation.notes) ||
    parsePendingKioskExtension(reservation.notes) ||
    isCompletedKioskExtension(reservation.notes)
  ) {
    return false;
  }
  return reservation.bookingType === "karaoke" || reservation.bookingType === "vip";
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function oneLine(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function bookingDateLabel(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: VENUE_TIMEZONE,
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(new Date(iso));
}

function durationLabel(minutes: number): string {
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return `${hours} hour${hours === 1 ? "" : "s"}`;
  }
  return `${minutes} minutes`;
}

function dashboardUrl(): string {
  // Owner alerts can run from cron without a browser hostname, so never inherit
  // the request origin for this production-only destination.
  return "https://onparbookings.com/staff";
}

function vipPackageLines(reservation: Reservation): string[] {
  if (reservation.bookingType !== "vip") return partyRoomAddonLines(reservation.notes);
  const vipPackage = parseVipPackage(reservation.vipAddon);
  if (!vipPackage) return [];
  return vipPackage.items.map(
    (item) =>
      `${item.label} x ${item.quantity} (${formatMoney(item.totalCents)})`,
  );
}

export function buildPaidBookingNotificationEmail(
  input: PaidBookingNotificationInput,
): { subject: string; text: string; html: string } {
  const { reservation } = input;
  const bookingLabel = reservation.bookingType === "vip" ? "VIP" : "karaoke";
  const date = bookingDateLabel(reservation.startsAt);
  const time = formatTimeRange(reservation.startsAt, reservation.endsAt);
  const duration = durationLabel(reservation.durationMinutes);
  const total = formatMoney(reservation.priceCents);
  const dashboard = dashboardUrl();
  const packageLines = vipPackageLines(reservation);
  const subject = `New paid ${bookingLabel} booking: ${oneLine(reservation.resourceName)} - ${date}`;
  const phone = reservation.guestPhone || "Not provided";
  const email = reservation.guestEmail || "Not provided";

  const text = [
    `New GoTab-paid ${bookingLabel} booking`,
    "",
    `Room: ${reservation.resourceName}`,
    `Date: ${date}`,
    `Time: ${time}`,
    `Duration: ${duration}`,
    `Guest: ${reservation.guestName}`,
    `Phone: ${phone}`,
    `Email: ${email}`,
    `Party size: ${reservation.partySize}`,
    `Paid total: ${total}`,
    `Confirmation: ${reservation.confirmationCode}`,
    ...(packageLines.length ? ["", "VIP package:", ...packageLines] : []),
    "",
    `Staff dashboard: ${dashboard}`,
  ].join("\n");

  const packageHtml = packageLines.length
    ? `<div style="margin-top:18px;padding-top:16px;border-top:1px solid #d8dde5;">
        <p style="margin:0 0 8px;font-weight:700;">VIP package</p>
        <ul style="margin:0;padding-left:20px;line-height:1.6;">${packageLines
          .map((line) => `<li>${escapeHtml(line)}</li>`)
          .join("")}</ul>
      </div>`
    : "";

  const html = `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;color:#171a21;line-height:1.45;">
      <p style="margin:0 0 6px;color:#27754a;font-size:13px;font-weight:700;text-transform:uppercase;">Payment verified by GoTab</p>
      <h1 style="margin:0 0 20px;font-size:24px;">New ${escapeHtml(bookingLabel)} booking</h1>
      <div style="padding:18px;border:1px solid #d8dde5;border-radius:8px;background:#f7f8fa;">
        <p style="margin:0 0 12px;font-size:19px;font-weight:700;">${escapeHtml(reservation.resourceName)}</p>
        <table role="presentation" style="width:100%;border-collapse:collapse;font-size:15px;">
          <tr><td style="padding:4px 16px 4px 0;color:#596170;">Date</td><td style="padding:4px 0;font-weight:600;">${escapeHtml(date)}</td></tr>
          <tr><td style="padding:4px 16px 4px 0;color:#596170;">Time</td><td style="padding:4px 0;font-weight:600;">${escapeHtml(time)}</td></tr>
          <tr><td style="padding:4px 16px 4px 0;color:#596170;">Duration</td><td style="padding:4px 0;">${escapeHtml(duration)}</td></tr>
          <tr><td style="padding:4px 16px 4px 0;color:#596170;">Guest</td><td style="padding:4px 0;">${escapeHtml(reservation.guestName)}</td></tr>
          <tr><td style="padding:4px 16px 4px 0;color:#596170;">Phone</td><td style="padding:4px 0;">${escapeHtml(phone)}</td></tr>
          <tr><td style="padding:4px 16px 4px 0;color:#596170;">Email</td><td style="padding:4px 0;">${escapeHtml(email)}</td></tr>
          <tr><td style="padding:4px 16px 4px 0;color:#596170;">Party size</td><td style="padding:4px 0;">${reservation.partySize}</td></tr>
          <tr><td style="padding:4px 16px 4px 0;color:#596170;">Paid total</td><td style="padding:4px 0;font-weight:700;">${escapeHtml(total)}</td></tr>
          <tr><td style="padding:4px 16px 4px 0;color:#596170;">Confirmation</td><td style="padding:4px 0;">${escapeHtml(reservation.confirmationCode)}</td></tr>
        </table>
        ${packageHtml}
      </div>
      <p style="margin:20px 0 0;"><a href="${escapeHtml(dashboard)}" style="display:inline-block;padding:11px 16px;border-radius:6px;background:#171a21;color:#fff;text-decoration:none;font-weight:700;">Open staff dashboard</a></p>
    </div>
  `;

  return { subject, text, html };
}
