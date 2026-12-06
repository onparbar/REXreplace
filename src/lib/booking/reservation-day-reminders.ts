import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { operatingDayInVenue, reservationDayInVenue, venueDateTimeToUtc } from "@/lib/venue-time";
import { buildReservationDayExtensionSms, reservationDayReminderPlan } from "./reservation-day-extension-preview";
import { getReservationDayExtensionOptions } from "./reservation-day-extension";
import { sendSms } from "@/lib/sms/twilio";
import type { Reservation } from "@/lib/types/reservation";

export async function recordPaidConfirmationSent(reservationId: string): Promise<void> {
  const db = createAdminClient();
  const { error } = await db.from("reservation_day_messages").upsert({
    reservation_id: reservationId, confirmation_sent_at: new Date().toISOString(),
  }, { onConflict: "reservation_id", ignoreDuplicates: true });
  if (error) console.error("[day-reminder] Confirmation receipt could not be recorded");
}

export async function runReservationDayReminders(now = new Date()) {
  const result = { claimed: 0, sent: 0, failed: 0, skipped: 0 };
  if (process.env.RESERVATION_DAY_TEXTS_ENABLED !== "true") return result;
  const day = reservationDayInVenue(now.toISOString());
  if (now < venueDateTimeToUtc(day, 10)) return result;
  const db = createAdminClient();
  const rollout = await db.from("reservation_day_rollout").select("activated_at").eq("id", true).single();
  if (rollout.error || !rollout.data) throw new Error("Reminder rollout is not configured");
  // The persisted launch date never moves forward during subsequent deployments.
  if (day <= reservationDayInVenue(rollout.data.activated_at)) return result;
  const next = new Date(`${day}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const tomorrow = next.toISOString().slice(0, 10);
  const { data, error } = await db.from("reservations").select("*")
    .eq("booking_type", "karaoke").eq("payment_status", "paid").in("status", ["confirmed", "checked_in"])
    .gte("starts_at", venueDateTimeToUtc(day, 0).toISOString()).lt("starts_at", venueDateTimeToUtc(tomorrow, 2).toISOString())
    .order("starts_at").limit(500);
  if (error) throw new Error("Reminder bookings could not be loaded");
  for (const row of data ?? []) {
    const source = rowToReservation(row as ReservationRow);
    if (operatingDayInVenue(source.startsAt) !== day) continue;
    const ledger = await db.from("reservation_day_messages").select("*").eq("reservation_id", source.id).maybeSingle();
    if (ledger.error) { result.failed++; continue; }
    // Older verified paid bookings predate this receipt ledger. Their paid-sync time
    // is a conservative lower bound; rollout waits until the following day.
    const confirmationSentAt = ledger.data?.confirmation_sent_at ?? source.gotabLastSyncAt ?? source.createdAt;
    const plan = reservationDayReminderPlan(source, { now, confirmationSentAt,
      alreadySent: Boolean(ledger.data?.claimed_at), rolloutActivatedAt: rollout.data.activated_at });
    if (!plan.eligible) continue;
    try {
      const options = await getReservationDayExtensionOptions(source, now);
      if (!options.choices.some(choice => choice.available)) { result.skipped++; continue; }
      const token = ledger.data?.token ?? crypto.randomUUID();
      if (!ledger.data) {
        const insert = await db.from("reservation_day_messages").upsert({ reservation_id: source.id, token,
          confirmation_sent_at: confirmationSentAt }, { onConflict: "reservation_id", ignoreDuplicates: true });
        if (insert.error) throw new Error("Reminder record could not be saved");
      }
      const claimed = await db.from("reservation_day_messages").update({ claimed_at: now.toISOString() })
        .eq("reservation_id", source.id).is("claimed_at", null).select("token").maybeSingle();
      if (claimed.error) throw new Error("Reminder could not be claimed");
      if (!claimed.data) continue;
      result.claimed++;
      const fresh = await db.from("reservations").select("*").eq("id", source.id).single();
      const latest: Reservation | null = fresh.data ? rowToReservation(fresh.data as ReservationRow) : null;
      if (fresh.error || !latest || !reservationDayReminderPlan(latest, { now: new Date(), confirmationSentAt,
        rolloutActivatedAt: rollout.data.activated_at }).eligible) { result.skipped++; continue; }
      const link = new URL("/add-time", "https://onparbookings.com");
      link.searchParams.set("id", source.id); link.searchParams.set("token", claimed.data.token);
      // Claim before the single provider attempt. Ambiguous failures are not retried
      // automatically, since Twilio may have accepted a request whose response was lost.
      const sent = await sendSms(latest.guestPhone!, buildReservationDayExtensionSms(latest, link.toString()), { singleAttempt: true });
      const saved = await db.from("reservation_day_messages").update({
        sent_at: sent ? new Date().toISOString() : null, outcome: sent ? "sent" : "failed_or_unknown",
      }).eq("reservation_id", source.id);
      if (saved.error) console.error("[day-reminder] Delivery status could not be saved");
      if (sent) result.sent++; else result.failed++;
    } catch {
      result.failed++;
      console.error("[day-reminder] Reminder processing failed");
    }
  }
  return result;
}
