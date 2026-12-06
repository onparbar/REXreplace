import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { rowToReservation, rowToSinga, type ReservationRow, type SingaRow } from "@/lib/reservations/map";
import { getImportedSchedule, mergeImportedReservations } from "@/lib/entertainment-schedule/client";
import { fetchReservationsForVenueRange } from "@/lib/supabase/reservation-queries";
import { getVenuePricingSnapshot } from "@/lib/pricing-config-store";
import { operatingDayInVenue } from "@/lib/venue-time";
import { reservationDayExtensionChoices, reservationDayReminderPlan, previewExtensionReceipt } from "./reservation-day-extension-preview";
import { bookWithCheckout } from "./checkout";
import { encodePendingKioskExtension } from "@/lib/reservations/kiosk-extension-metadata";
import { buildProtectedCheckoutUrl } from "@/lib/gotab/checkout-url";
import { isSessionLive } from "@/lib/singa/session-utils";
import { setStaffSingaSessionExpiration } from "@/lib/singa/session";
import { overlapsExisting } from "@/lib/reservations/availability";
import { sendSms } from "@/lib/sms/twilio";
import { completedKioskExtensionNote } from "@/lib/reservations/kiosk-extension-metadata";
import { requestKaraokeHelp } from "@/lib/help-alerts";
import type { Reservation } from "@/lib/types/reservation";

export const RESERVATION_DAY_SESSION = "reservation-day";

export async function authorizeReservationDayLink(id: string, token: string): Promise<Reservation> {
  if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[0-9a-f-]{36}$/i.test(token)) throw new Error("This extra-time link is invalid or expired");
  const db = createAdminClient();
  const ledger = await db.from("reservation_day_messages").select("reservation_id").eq("reservation_id", id).eq("token", token).maybeSingle();
  if (ledger.error || !ledger.data) throw new Error("This extra-time link is invalid or expired");
  const booking = await db.from("reservations").select("*").eq("id", id).single();
  if (booking.error || !booking.data) throw new Error("This extra-time link is invalid or expired");
  const source = rowToReservation(booking.data as ReservationRow);
  const plan = reservationDayReminderPlan(source, { now: new Date(), confirmationSentAt: source.createdAt });
  // A link remains viewable at the three-hour cap, but can never create a checkout.
  if (!plan.eligible && source.durationMinutes < 180) throw new Error("Extra time is not available for this booking now");
  if (source.bookingType !== "karaoke" || source.paymentStatus !== "paid" || !["confirmed", "checked_in"].includes(source.status)
    || Date.parse(source.endsAt) <= Date.now() || operatingDayInVenue(source.startsAt) !== operatingDayInVenue(new Date().toISOString())) {
    throw new Error("Extra time is not available for this booking now");
  }
  return source;
}

async function existingFor(source: Reservation) {
  const day = operatingDayInVenue(source.startsAt);
  const next = new Date(`${day}T12:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
  const [local, imported] = await Promise.all([
    fetchReservationsForVenueRange(day, next.toISOString().slice(0, 10)),
    getImportedSchedule(day, day, { requireFresh: true }),
  ]);
  return mergeImportedReservations(local, imported.reservations);
}

async function sessionsFor(source: Reservation) {
  const { data, error } = await createAdminClient().from("singa_sessions").select("*")
    .eq("reservation_id", source.id).order("created_at", { ascending: false });
  if (error) throw new Error("Could not verify the current room timer");
  return (data ?? []).map(row => rowToSinga(row as SingaRow));
}

export async function getReservationDayExtensionOptions(source: Reservation, now = new Date()) {
  const session = source.status === "checked_in" ? (await sessionsFor(source)).find(s => isSessionLive(s, now)) : null;
  const [existing, pricing] = await Promise.all([existingFor(source), getVenuePricingSnapshot()]);
  const choices = reservationDayExtensionChoices(source, existing, pricing.config, now, session?.expiresAt);
  const beforeArrivalClosing = source.status === "confirmed" && Date.parse(source.startsAt) - now.getTime() <= 15 * 60_000;
  const legacyKioskAdjustment = source.gotabSyncStatus?.startsWith("kiosk_extension:");
  if (legacyKioskAdjustment) {
    // Older kiosk fulfillment did not roll the extra payment into source.priceCents.
    // Never quote another package difference from an incomplete payment basis.
    for (const choice of choices) { choice.available = false; choice.reason = "Staff can verify your previous added-time payment and help extend this booking."; }
  }
  if (beforeArrivalClosing || (source.status === "checked_in" && !session)) {
    for (const choice of choices) { choice.available = false; choice.reason = "Please check in and start your room, then add time at the kiosk."; }
  }
  const pending = await createAdminClient().from("reservation_day_extensions").select("extension_id,state")
    .eq("source_id", source.id).in("state", ["pending", "applied", "review"]).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (pending.error) throw new Error("Could not verify existing extension checkouts");
  let resumeUrl: string | null = null;
  if (pending.data) {
    const checkout = await createAdminClient().from("reservations").select("*").eq("id", pending.data.extension_id).single();
    if (checkout.error) throw new Error("Could not verify your payment link");
    const hold = checkout.data ? rowToReservation(checkout.data as ReservationRow) : null;
    if (hold && hold.paymentStatus === "pending" && hold.status === "pending_payment" && Date.parse(hold.createdAt) + 600_000 > now.getTime()) {
      resumeUrl = hold.gotabTabUuid && hold.gotabReference ? buildProtectedCheckoutUrl(hold) : null;
      for (const choice of choices) { choice.available = false; choice.reason = "An extension checkout is already being prepared or awaiting payment."; }
    } else if (pending.data.state !== "pending" || hold?.paymentStatus === "paid") {
      for (const choice of choices) { choice.available = false; choice.reason = "Your previous extension is being confirmed. Staff can help if needed."; }
    }
  }
  return { choices, resumeUrl };
}

export async function createReservationDayCheckout(source: Reservation, hours: number) {
  if (![1, 2, 3].includes(hours)) throw new Error("Choose full extra hours");
  const options = await getReservationDayExtensionOptions(source);
  const selected = options.choices.find(c => c.hours === hours && c.available);
  if (!selected) throw new Error("That extra time is no longer available. Refresh to check your booking.");
  const result = await bookWithCheckout({ resourceCode: source.resourceCode, guestName: source.guestName,
    guestEmail: source.guestEmail ?? "", guestPhone: source.guestPhone!, partySize: source.partySize,
    startsAt: selected.startsAt, durationMinutes: hours * 60, excludeReservationId: source.id,
    extensionSource: source, reservationDayExtension: true, allowUnalignedStart: true,
    checkoutOrigin: "https://onparbookings.com", sendPaymentLinkSms: false,
    notes: encodePendingKioskExtension({ sourceReservationId: source.id, sourceSessionId: RESERVATION_DAY_SESSION,
      durationMinutes: hours * 60, targetSingaExpiresAt: selected.endsAt }),
  });
  if (!result.payUrl) throw new Error("Your payment link is not ready. Please refresh before trying again.");
  return result.payUrl;
}

export async function finalizeReservationDayExtension(extension: Reservation): Promise<void> {
  const db = createAdminClient();
  const { data: attempt, error } = await db.from("reservation_day_extensions").select("*").eq("extension_id", extension.id).single();
  if (error || !attempt) throw new Error("The paid extension record could not be verified");
  if (attempt.state === "complete") return;
  try {
    const sourceRow = await db.from("reservations").select("*").eq("id", attempt.source_id).single();
    if (sourceRow.error || !sourceRow.data) throw new Error("The original booking was not found");
    const source = rowToReservation(sourceRow.data as ReservationRow);
    const existing = (await existingFor(source)).filter(r => r.id !== extension.id);
    if (overlapsExisting(existing, source.resourceCode, extension.startsAt, extension.endsAt, source.id)) throw new Error("The extension now conflicts with another booking");
    const applied = await db.rpc("apply_reservation_day_extension", { p_extension_id: extension.id });
    if (applied.error || !applied.data) throw new Error("The paid extension needs staff verification");
    const updated = rowToReservation(applied.data as ReservationRow);
    const running = updated.status === "checked_in";
    if (running) {
      const session = (await sessionsFor(updated)).find(s => isSessionLive(s));
      if (!session) throw new Error("The room timer needs staff verification");
      if (Date.parse(session.expiresAt) !== Date.parse(updated.endsAt)) {
        await setStaffSingaSessionExpiration(updated, session, updated.endsAt, false);
      }
    }
    // Child remains a payment receipt, not a second bookable calendar block.
    const saved = await db.from("reservations").update({ status: "completed", notes: completedKioskExtensionNote(updated.id), gotab_sync_status: "reservation_day_extension_applied" }).eq("id", extension.id);
    if (saved.error) throw new Error("The extension receipt could not be completed");
    const complete = await db.from("reservation_day_extensions").update({ state: "complete", notification_claimed_at: new Date().toISOString() })
      .eq("extension_id", extension.id).is("notification_claimed_at", null).select("extension_id").maybeSingle();
    if (complete.error) throw new Error("The extension confirmation could not be saved");
    if (complete.data && updated.guestPhone) {
      await sendSms(updated.guestPhone, previewExtensionReceipt(updated, {
        hours: extension.durationMinutes / 60, available: true, reason: null, priceCents: extension.priceCents,
        startsAt: extension.startsAt, endsAt: extension.endsAt,
      }, running), { singleAttempt: true });
    }
  } catch (failure) {
    // Keep paid receipts discoverable for the maintenance job; never silently
    // convert a paid extension into a new independent reservation.
    await db.from("reservation_day_extensions").update({ state: "review" }).eq("extension_id", extension.id).eq("state", "pending");
    await requestKaraokeHelp(`${extension.resourceName}: paid extra-time purchase needs staff verification. Check the booking and GoTab receipt before changing the room timer.`);
    throw failure;
  }
}

export async function retryReservationDayExtensions() {
  const db = createAdminClient();
  const { data, error } = await db.from("reservation_day_extensions").select("extension_id")
    .in("state", ["pending", "applied"]).order("created_at").limit(25);
  if (error) throw new Error("Extension recovery records could not be loaded");
  let completed = 0;
  for (const item of data ?? []) {
    const booking = await db.from("reservations").select("*").eq("id", item.extension_id).eq("payment_status", "paid").maybeSingle();
    if (booking.error) throw new Error("Extension payment state could not be loaded");
    if (!booking.data) continue;
    try { await finalizeReservationDayExtension(rowToReservation(booking.data as ReservationRow)); completed++; }
    catch { console.error("[day-extension] Paid extension requires verification"); }
  }
  return completed;
}
