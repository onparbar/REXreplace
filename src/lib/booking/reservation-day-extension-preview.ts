import { ROOM_CLEANING_MINUTES } from "@/lib/room-cleaning-shared";
import { KARAOKE_MAX_BOOKING_HOURS } from "@/lib/constants";
import { intervalFitsVenueHours, overlapsExisting } from "@/lib/reservations/availability";
import { formatVenueTime, operatingDayInVenue, reservationDayInVenue, venueDateTimeToUtc, VENUE_TIMEZONE } from "@/lib/venue-time";
import { formatMoney, formatTimeRange } from "@/lib/format";
import type { Reservation } from "@/lib/types/reservation";
import type { VenuePricingConfig } from "@/lib/pricing-config";
import { partyRoomExtensionPrice } from "./party-room-extension-price";

// Pure preview rules only. Nothing here schedules a job or contacts a provider.
export function reservationDayReminderPlan(source: Reservation, input: {
  now: Date; confirmationSentAt: string | null; alreadySent?: boolean; hour?: number; rolloutActivatedAt?: string;
}): { eligible: boolean; dueAt: string | null; reason: string } {
  if (input.alreadySent) return { eligible: false, dueAt: null, reason: "Already sent for this booking." };
  const kind = source.gotabSyncStatus?.toLowerCase() ?? "";
  if (![source.startsAt, source.endsAt, source.createdAt].every(value => Number.isFinite(Date.parse(value))) ||
    Date.parse(source.endsAt) <= Date.parse(source.startsAt) || !Number.isFinite(input.now.getTime())) {
    return { eligible: false, dueAt: null, reason: "Booking dates could not be verified." };
  }
  if (source.bookingType !== "karaoke" || source.paymentStatus !== "paid" ||
    !["confirmed", "checked_in"].includes(source.status) || !source.guestPhone ||
    !source.gotabTabUuid || source.priceCents <= 0 || /void|refund|cancel|expired/.test(kind) || kind.startsWith("staff_") ||
    kind === "rex_imported" || source.enteredByEmployeeName || source.gotabReference?.startsWith("rex:") ||
    /^(Walk-in \(staff\)|Event booking \(staff\)|KIOSK_EXTENSION:|CUSTOMER_MODIFICATION:)/.test(source.notes ?? "")) {
    return { eligible: false, dueAt: null, reason: "Only active, verified customer-paid karaoke bookings qualify." };
  }
  if (source.durationMinutes >= KARAOKE_MAX_BOOKING_HOURS * 60) return { eligible: false, dueAt: null, reason: "The booking already reaches the 3-hour maximum." };
  const confirmedAt = Date.parse(input.confirmationSentAt ?? "");
  if (!Number.isFinite(confirmedAt)) return { eligible: false, dueAt: null, reason: "Wait for the paid booking confirmation to be sent first." };
  const day = operatingDayInVenue(source.startsAt);
  if (input.rolloutActivatedAt !== undefined) {
    if (!Number.isFinite(Date.parse(input.rolloutActivatedAt))) {
      return { eligible: false, dueAt: null, reason: "Reminder rollout date could not be verified." };
    }
    if (day <= reservationDayInVenue(input.rolloutActivatedAt)) {
      return { eligible: false, dueAt: null, reason: "Launch-day and earlier reservations are excluded from the reminder rollout." };
    }
  }
  const due = new Date(Math.max(venueDateTimeToUtc(day, input.hour ?? 10).getTime(), confirmedAt + 5 * 60_000));
  if (due.getTime() >= Date.parse(source.endsAt)) return { eligible: false, dueAt: null, reason: "There is no reminder window left before this reservation ends." };
  if (input.now.getTime() >= Date.parse(source.endsAt) || input.now.getTime() < Date.parse(source.createdAt)) return { eligible: false, dueAt: null, reason: "This booking is not active for a reminder." };
  if (reservationDayInVenue(input.now.toISOString()) !== day || input.now < due) {
    return { eligible: false, dueAt: due.toISOString(), reason: "Scheduled for the reservation day, after the paid confirmation." };
  }
  return { eligible: true, dueAt: due.toISOString(), reason: "Ready for one reservation-day text." };
}

export type ReservationDayExtensionChoice = {
  hours: number; available: boolean; reason: string | null; priceCents: number; startsAt: string; endsAt: string;
};

export function reservationDayExtensionChoices(source: Reservation, existing: Reservation[], pricing: VenuePricingConfig, now: Date, sessionExpiresAt?: string): ReservationDayExtensionChoice[] {
  if (source.bookingType !== "karaoke" || source.paymentStatus !== "paid" || !["confirmed", "checked_in"].includes(source.status)) return [];
  const startMs = Math.max(Date.parse(source.endsAt), sessionExpiresAt ? Date.parse(sessionExpiresAt) : Date.parse(source.endsAt));
  if (!Number.isFinite(startMs) || now.getTime() >= startMs || operatingDayInVenue(now.toISOString()) !== operatingDayInVenue(source.startsAt)) return [];
  const startsAt = new Date(startMs).toISOString();
  return [1, 2, 3].map(hours => {
    const endsAt = new Date(startMs + hours * 60 * 60_000).toISOString();
    let reason: string | null = null;
    let priceCents = 0;
    if (source.durationMinutes + hours * 60 > KARAOKE_MAX_BOOKING_HOURS * 60) reason = "3-hour booking maximum";
    else if (!intervalFitsVenueHours(operatingDayInVenue(source.startsAt), startsAt, endsAt)) reason = "Past the last room end time";
    else if (overlapsExisting(existing, source.resourceCode, startsAt, endsAt, source.id)) reason = `Next booking needs its ${ROOM_CLEANING_MINUTES}-minute reset`;
    else {
      try { priceCents = partyRoomExtensionPrice(source, hours * 60, pricing); }
      catch (error) { reason = error instanceof Error ? error.message : "Please ask staff for help"; }
    }
    return { hours, available: !reason, reason, priceCents, startsAt, endsAt };
  });
}

export function buildReservationDayExtensionSms(source: Reservation, addTimeUrl: string): string {
  const day = new Intl.DateTimeFormat("en-US", {timeZone: VENUE_TIMEZONE, weekday:"short", month:"short", day:"numeric"}).format(new Date(source.startsAt));
  return [
    "On Par Entertainment: your karaoke reservation is today!",
    `${source.resourceName} · ${day} · ${formatTimeRange(source.startsAt, source.endsAt)}`,
    "",
    "Want more karaoke time? See extra hours and pay only the difference:",
    addTimeUrl,
    "",
    "Up to 3 hours total, subject to availability. Your original booking stays confirmed.",
    "Reply STOP to opt out.",
  ].join("\n");
}

export function previewExtensionReceipt(source: Reservation, choice: ReservationDayExtensionChoice, running: boolean): string {
  return ["On Par Entertainment: karaoke time added", `${source.resourceName}: ${choice.hours} additional hour${choice.hours === 1 ? "" : "s"}`,
    `Your reservation now ends at ${formatVenueTime(choice.endsAt)}.`, `Paid: ${formatMoney(choice.priceCents)}`,
    running ? "The time was added directly to your current room. No new check-in is needed." : "Your room has not started. When you arrive, enter your booking phone number on the kiosk in the public karaoke space (not your room) and tap Start my room.",
    "Reply STOP to opt out."].join("\n");
}
