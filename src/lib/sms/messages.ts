import { VENUE_NAME } from "@/lib/constants";
import { partyRoomAddonLines } from "@/lib/party-room-package";
import { formatMoney, formatTimeRange } from "@/lib/format";
import { publicAppBaseUrl } from "@/lib/reservations/customer-links";
import { buildReservationModifyUrl } from "@/lib/reservations/customer-links";
import type { Reservation } from "@/lib/types/reservation";
import { parsePendingKioskExtension } from "@/lib/reservations/kiosk-extension-metadata";
import { formatVenueTime, VENUE_TIMEZONE } from "@/lib/venue-time";
import {
  vipPackagePricingLines,
  vipPackageSummaryLines,
} from "@/lib/vip-addons";

function venueName(): string {
  return process.env.VENUE_NAME?.trim() || VENUE_NAME;
}

function bookingLine(reservation: Reservation): string {
  const when = new Intl.DateTimeFormat("en-US", {
    timeZone: VENUE_TIMEZONE,
    weekday: "short",
    month: "short",
    day: "numeric",
  })
    .format(new Date(reservation.startsAt))
    .replace(/,/g, "");
  const time = formatTimeRange(reservation.startsAt, reservation.endsAt);
  return `${reservation.resourceName} ${when} ${time}`;
}

function smsLines(lines: Array<string | null | undefined>): string {
  return lines.filter((line): line is string => Boolean(line)).join("\n");
}

/** Sent when the guest starts checkout - payment link plus reservation details. */
export function buildCheckoutBookingSms(
  reservation: Reservation,
  payUrl: string | null | undefined,
): string {
  const kioskExtension = parsePendingKioskExtension(reservation.notes);
  if (kioskExtension) {
    return smsLines([
      `${venueName()}: payment link for added karaoke time`,
      `${reservation.resourceName}: ${kioskExtension.durationMinutes / 60} additional hour${kioskExtension.durationMinutes === 60 ? "" : "s"}`,
      `Additional amount: ${formatMoney(reservation.priceCents)}`,
      "Complete payment within 10 minutes to keep this extension available.",
      payUrl ? "Pay here:" : "Payment link is being prepared.",
      payUrl,
      "After payment, the time will be added directly to your current room.",
      "Reply STOP to opt out.",
    ]);
  }

  if (reservation.bookingType === "karaoke") {
    return smsLines([
      `${venueName()}: karaoke payment link`,
      bookingLine(reservation),
      `Total: ${formatMoney(reservation.priceCents)}`,
      `Confirmation: ${reservation.confirmationCode}`,
      "Complete payment within 10 minutes to keep this time reserved.",
      "After payment, changes must be made at least 24 hours before your scheduled start time.",
      payUrl ? "Pay here:" : "Payment link is being prepared.",
      payUrl,
      `After payment, we will text your check-in instructions.`,
      "Reply STOP to opt out.",
    ]);
  }

  return smsLines([
    `${venueName()}: VIP payment link`,
    bookingLine(reservation),
    "Your VIP section is free. Package selections:",
    ...vipPackageSummaryLines(reservation.vipAddon),
    ...vipPackagePricingLines(reservation.vipAddon),
    `Confirmation: ${reservation.confirmationCode}`,
    "Complete payment within 10 minutes to keep this time reserved.",
    "After payment, more than 24 hours before your start time, your confirmation link lets you add package items. Existing items cannot be removed, and your VIP section, date, and time cannot be changed.",
    payUrl ? "Pay here:" : "Payment link is being prepared.",
    payUrl,
    "We will text your confirmation after payment.",
    "Reply STOP to opt out.",
  ]);
}

export function buildExpiredCheckoutSms(requestOrigin?: string): string {
  const base = publicAppBaseUrl(requestOrigin);
  return smsLines([
    `${venueName()}: your 10-minute checkout expired.`,
    "No payment or reservation change was completed, and that time is no longer held.",
    "Choose from current availability to finish booking:",
    base,
    "Reply STOP to opt out.",
  ]);
}

export function buildExpiredVipAddonCheckoutSms(
  requestOrigin?: string,
): string {
  const base = publicAppBaseUrl(requestOrigin);
  return smsLines([
    `${venueName()}: your 10-minute VIP add-on checkout expired.`,
    "No additional items were charged or added. Your original paid VIP reservation and package are unchanged.",
    "Use your reservation modification link to try again more than 24 hours before your start time:",
    base,
    "Reply STOP to opt out.",
  ]);
}

export function buildKioskExtensionPaidSms(
  reservation: Reservation,
  addedMinutes: number,
): string {
  return smsLines([
    `${venueName()}: karaoke time added`,
    `${reservation.resourceName}: ${addedMinutes / 60} additional hour${addedMinutes === 60 ? "" : "s"}`,
    `Your room now runs until ${formatVenueTime(reservation.endsAt)}.`,
    "The time was added directly to your current room. No new check-in is needed.",
    "Reply STOP to opt out.",
  ]);
}

/** Sent when GoTab payment completes with the guest self-start instructions. */
export function buildPaidBookingSms(
  reservation: Reservation,
  requestOrigin?: string,
): string {
  const modifyUrl = buildReservationModifyUrl(reservation, requestOrigin);

  if (reservation.bookingType === "karaoke") {
    return smsLines([
      `${venueName()}: karaoke confirmed`,
      bookingLine(reservation),
      `Paid: ${formatMoney(reservation.priceCents)}`,
      ...partyRoomAddonLines(reservation.notes),
      "Walk back to karaoke up to 5 minutes early. Enter your booking phone number on the kiosk in the public karaoke space (not your room) and tap Start my room. Your room ends at the scheduled time above.",
      "No refunds. Changes close 24 hours before your start time:",
      modifyUrl,
      "Reply STOP to opt out.",
    ]);
  }

  return smsLines([
    `${venueName()}: VIP reservation confirmed`,
    bookingLine(reservation),
    "Package selections:",
    ...vipPackageSummaryLines(reservation.vipAddon),
    `Paid: ${formatMoney(reservation.priceCents)}`,
    "Your food will be ready at the VIP start time.",
    "No refunds. More than 24 hours before your start time, you may add package items only; existing items, section, date, and time cannot be changed:",
    modifyUrl,
    "Reply STOP to opt out.",
  ]);
}

/** Sent immediately after a paid booking is changed without an added charge. */
export function buildModifiedBookingSms(
  reservation: Reservation,
  requestOrigin?: string,
): string {
  const modifyUrl = buildReservationModifyUrl(reservation, requestOrigin);
  return smsLines([
    `${venueName()}: reservation updated`,
    bookingLine(reservation),
    reservation.bookingType === "vip" ? "Package selections:" : null,
    ...(reservation.bookingType === "vip"
      ? vipPackageSummaryLines(reservation.vipAddon)
      : partyRoomAddonLines(reservation.notes)),
    reservation.bookingType === "vip"
      ? `Package total: ${formatMoney(reservation.priceCents)}`
      : null,
    reservation.bookingType === "karaoke"
      ? "Walk back to karaoke up to 5 minutes early. Enter your booking phone number on the kiosk in the public karaoke space (not your room) and tap Start my room. Your room ends at the scheduled time above."
      : "Your added VIP items are confirmed. Your food will be ready at the VIP start time.",
    reservation.bookingType === "vip"
      ? "No refunds. More than 24 hours before your start time, you may add more package items only:"
      : "This replaces your previous time. No refunds. Further changes close 24 hours before your start time:",
    modifyUrl,
    "Reply STOP to opt out.",
  ]);
}

/** Sent after check-in starts only the reservation's mapped Singa room. */
export function buildRoomStartedSms(
  reservation: Reservation,
): string {
  const ends = formatVenueTime(reservation.endsAt);
  return smsLines([
    `${venueName()}: ${reservation.resourceName} started`,
    "You started only your reserved karaoke room.",
    `Your reservation ends at ${ends}.`,
    `Confirmation: ${reservation.confirmationCode}`,
    "Reply STOP to opt out.",
  ]);
}
