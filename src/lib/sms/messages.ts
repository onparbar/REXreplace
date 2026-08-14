import { format, parseISO } from "date-fns";
import { VENUE_NAME } from "@/lib/constants";
import { formatMoney, formatTimeRange } from "@/lib/format";
import { publicAppBaseUrl } from "@/lib/reservations/customer-links";
import { buildReservationModifyUrl } from "@/lib/reservations/customer-links";
import type { Reservation } from "@/lib/types/reservation";
import { parsePendingModification } from "@/lib/reservations/modification-metadata";
import { parsePendingKioskExtension } from "@/lib/reservations/kiosk-extension-metadata";
import { formatVenueTime } from "@/lib/venue-time";
import {
  vipPackagePricingLines,
  vipPackageSummaryLines,
} from "@/lib/vip-addons";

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
      `${venueName()}: finish adding karaoke time`,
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
      `${venueName()}: finish your karaoke booking`,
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
    `${venueName()}: finish your VIP reservation`,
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

export function buildKioskExtensionPaidSms(
  reservation: Reservation,
  addedMinutes: number,
): string {
  return smsLines([
    `${venueName()}: karaoke time added`,
    `${reservation.resourceName}: ${addedMinutes / 60} additional hour${addedMinutes === 60 ? "" : "s"}`,
    `Your room now runs until ${format(parseISO(reservation.endsAt), "h:mm a")}.`,
    "The time was added directly to your current room. No new check-in is needed.",
    "Reply STOP to opt out.",
  ]);
}

/** Sent when GoTab payment completes with the guest self-start instructions. */
export function buildPaidBookingSms(
  reservation: Reservation,
  requestOrigin?: string,
): string {
  const checkIn = checkInUrl(requestOrigin);
  const modifyUrl = buildReservationModifyUrl(reservation, requestOrigin);

  if (reservation.bookingType === "karaoke") {
    return smsLines([
      `${venueName()}: karaoke confirmed`,
      bookingLine(reservation),
      `Paid: ${formatMoney(reservation.priceCents)}`,
      "When you arrive:",
      "1. Walk back to karaoke up to 5 minutes before your reservation.",
      "2. Enter your booking phone number on the check-in tablet there.",
      "3. Tap Start my room. You will start only your reserved karaoke room.",
      "4. Go to your reserved room and start singing.",
      "Your room ends at the scheduled reservation end time shown above, whether you check in early or arrive late.",
      "Check in here:",
      checkIn,
      "Reservations are non-refundable. Changes must be made at least 24 hours before your scheduled start time.",
      "Change your reservation here:",
      modifyUrl,
      "Reply STOP to opt out.",
    ]);
  }

  return smsLines([
    `${venueName()}: VIP reservation confirmed`,
    bookingLine(reservation),
    "Package selections:",
    ...vipPackageSummaryLines(reservation.vipAddon),
    ...vipPackagePricingLines(reservation.vipAddon),
    `Paid: ${formatMoney(reservation.priceCents)}`,
    `Confirmation: ${reservation.confirmationCode}`,
    "Reservations are non-refundable. More than 24 hours before your start time, this link lets you add VIP package items. Existing items cannot be removed, and the VIP section, date, and time cannot be changed.",
    "Add to your VIP package here:",
    modifyUrl,
    "Reply STOP to opt out.",
  ]);
}

/** Sent immediately after a paid booking is changed without an added charge. */
export function buildModifiedBookingSms(
  reservation: Reservation,
  requestOrigin?: string,
): string {
  const checkIn = checkInUrl(requestOrigin);
  const modifyUrl = buildReservationModifyUrl(reservation, requestOrigin);
  return smsLines([
    `${venueName()}: reservation updated`,
    bookingLine(reservation),
    `Booked time: ${reservation.durationMinutes} min`,
    reservation.bookingType === "vip" ? "Package selections:" : null,
    ...(reservation.bookingType === "vip"
      ? vipPackageSummaryLines(reservation.vipAddon)
      : []),
    ...(reservation.bookingType === "vip"
      ? vipPackagePricingLines(reservation.vipAddon)
      : []),
    reservation.bookingType === "vip"
      ? `Package total: ${formatMoney(reservation.priceCents)}`
      : null,
    reservation.bookingType === "karaoke" ? "When you arrive:" : null,
    reservation.bookingType === "karaoke"
      ? "1. Walk back to karaoke up to 5 minutes before your reservation and enter your booking phone number on the check-in tablet there."
      : null,
    reservation.bookingType === "karaoke"
      ? "2. Tap Start my room. You will start only your reserved karaoke room."
      : null,
    reservation.bookingType === "karaoke"
      ? "3. Go to your reserved room. It ends at the scheduled reservation end time shown above, whether you check in early or arrive late."
      : null,
    reservation.bookingType === "karaoke" ? "Check in here:" : null,
    reservation.bookingType === "karaoke" ? checkIn : null,
    reservation.bookingType === "vip"
      ? "Your added VIP items are confirmed. Your section, date, and time are unchanged."
      : "This replaces the time in your previous confirmation.",
    reservation.bookingType === "vip"
      ? "Reservations are non-refundable. More than 24 hours before your start time, you may use this link to add more package items. Existing items cannot be removed."
      : "Reservations are non-refundable. Any further change must be made at least 24 hours before your scheduled start time.",
    reservation.bookingType === "vip"
      ? "Add more VIP items here:"
      : "Change your reservation again here:",
    modifyUrl,
    "Reply STOP to opt out.",
  ]);
}

/** Sent when a requested change needs only the positive price difference paid. */
export function buildModificationPaymentSms(
  reservation: Reservation,
  additionalAmountCents: number,
  payUrl: string,
): string {
  const modification = parsePendingModification(reservation.notes);
  return smsLines([
    modification?.modificationKind === "vip_addons"
      ? `${venueName()}: finish adding to your VIP package`
      : `${venueName()}: finish your reservation change`,
    bookingLine(reservation),
    ...(modification?.addedItems?.map(
      (item) => `Add ${item.quantity}x ${item.label}: ${formatMoney(item.totalCents)}`,
    ) ?? []),
    `Additional amount due: ${formatMoney(additionalAmountCents)}`,
    modification?.modificationKind === "vip_addons"
      ? "Your current VIP package stays in place until this payment is completed. Your section, date, and time do not change."
      : "Your current reservation stays in place until this payment is completed.",
    modification?.modificationKind === "vip_addons"
      ? "Pay for these additions here:"
      : "Pay the difference here:",
    payUrl,
    "We will text the updated confirmation after payment.",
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
