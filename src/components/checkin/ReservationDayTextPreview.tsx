"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { VENUE_LOGO_URL } from "@/lib/constants";
import { PARTY_ROOM_PREVIEW_PRICING } from "@/lib/pricing-config";
import { formatMoney, formatTimeRange } from "@/lib/format";
import type { Reservation } from "@/lib/types/reservation";
import { buildReservationDayExtensionSms, previewExtensionReceipt, reservationDayExtensionChoices, reservationDayReminderPlan, type ReservationDayExtensionChoice } from "@/lib/booking/reservation-day-extension-preview";
import styles from "./reservation-day-text-preview.module.css";

type Scenario = "arrival" | "one-hour" | "running" | "blocked" | "maximum" | "closing" | "cancelled";
type Stage = "message" | "hours" | "payment" | "paid" | "expired" | "changed";

function sampleBooking(scenario: Scenario): Reservation {
  const start = scenario === "closing" ? "2026-12-06T03:30:00Z" : "2026-12-05T23:00:00Z";
  const hours = scenario === "maximum" ? 3 : scenario === "one-hour" ? 1 : 2;
  return { id: "preview-booking", confirmationCode: "PREVIEW-P", reservationToken: "preview-only", resourceCode: "P", resourceName: "The Prime", bookingType: "karaoke",
    guestName: "Preview Guest", guestEmail: null, guestPhone: "+19375550123", partySize: 14,
    startsAt: start, endsAt: new Date(Date.parse(start) + hours * 3_600_000).toISOString(), durationMinutes: hours * 60,
    priceCents: hours === 3 ? 18500 : hours === 1 ? 8900 : 13800, paymentStatus: "paid", status: scenario === "cancelled" ? "cancelled" : scenario === "running" ? "checked_in" : "confirmed",
    notes: null, enteredByEmployeeName: null, gotabReference: "https://gotab.io/preview-only", gotabTabUuid: "preview-paid-tab", gotabDepositTabUuid: "preview-paid-tab",
    gotabLastSyncAt: "2026-11-30T20:00:00Z", gotabSyncStatus: "paid", vipAddon: null, vipBookingKind: null,
    createdAt: "2026-11-30T20:00:00Z", updatedAt: "2026-11-30T20:00:00Z" };
}

export function ReservationDayTextPreview() {
  const [scenario, setScenario] = useState<Scenario>("arrival");
  const [stage, setStage] = useState<Stage>("message");
  const [selected, setSelected] = useState<number | null>(null);
  const [bookingUpdate, setBookingUpdate] = useState<Partial<Reservation> | null>(null);
  const [paidReceipt, setPaidReceipt] = useState<ReservationDayExtensionChoice | null>(null);
  const guestPageRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (stage === "message" || !window.matchMedia("(max-width: 760px)").matches) return;
    const frame = requestAnimationFrame(() => guestPageRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    return () => cancelAnimationFrame(frame);
  }, [stage]);
  const originalBooking = useMemo(() => sampleBooking(scenario), [scenario]);
  const source = { ...originalBooking, ...bookingUpdate };
  const running = scenario === "running";
  const now = new Date(running ? "2026-12-06T00:15:00Z" : "2026-12-05T15:00:00Z");
  const existing = scenario === "blocked" ? [{ ...source, id: "next-booking", startsAt: "2026-12-06T02:10:00Z", endsAt: "2026-12-06T03:10:00Z", durationMinutes: 60 }] : [];
  const choices = reservationDayExtensionChoices(source, existing, PARTY_ROOM_PREVIEW_PRICING, now);
  const choice = stage === "paid" ? paidReceipt : choices.find(c => c.hours === selected && c.available) ?? null;
  const reminder = reservationDayReminderPlan(source, { now: new Date("2026-12-05T15:00:00Z"), confirmationSentAt: "2026-11-30T20:00:00Z" });
  const canOffer = reminder.eligible && choices.some(c => c.available);
  const initialReminder = reservationDayReminderPlan(originalBooking, { now: new Date("2026-12-05T15:00:00Z"), confirmationSentAt: "2026-11-30T20:00:00Z" });
  const smsWasOffered = initialReminder.eligible && reservationDayExtensionChoices(originalBooking, existing, PARTY_ROOM_PREVIEW_PRICING, now).some(c => c.available);
  const sms = buildReservationDayExtensionSms(originalBooking, "https://onparbookings.com/add-time/your-booking");
  const splitSms = sms.split("https://onparbookings.com/add-time/your-booking");
  const go = (next: Stage) => { setStage(next); if (next === "hours") setSelected(null); };
  function mockCheckout() {
    // A real implementation must repeat the same checks against fresh server data.
    if (choice && canOffer) go("payment");
  }
  return <main className={styles.page}>
    <header className={styles.toolbar}><div><span className={styles.local}>Local preview</span><h1>Reservation-day extra time</h1><p>No texts, payment links, bookings, or room controls are connected.</p></div>
      <label>Preview scenario<select value={scenario} onChange={e => { setScenario(e.target.value as Scenario); setStage("message"); setSelected(null); setBookingUpdate(null); setPaidReceipt(null); }}>
        <option value="arrival">Before arrival · 2 hours booked</option><option value="one-hour">Before arrival · 1 hour booked</option><option value="running">Room already running</option><option value="blocked">Next booking blocks extra time</option>
        <option value="maximum">Already booked for 3 hours</option><option value="closing">Ends at closing time</option><option value="cancelled">Cancelled booking</option>
      </select></label></header>
    <div className={styles.layout}>
      <section className={styles.textPanel} aria-labelledby="day-text-title"><p className={styles.eyebrow}>Saturday, December 5 · 10:00 AM Eastern</p><h2 id="day-text-title">The follow-up text</h2>
        <p className={styles.sent}>Original paid confirmation already sent</p>
        {smsWasOffered ? <div className={styles.bubble}>{splitSms[0]}<a href="?step=hours" onClick={e => { e.preventDefault(); go("hours"); }}>https://onparbookings.com/add-time/your-booking</a>{splitSms[1]}</div>
          : <div className={styles.skipped}><strong>No extra-time text would be sent</strong><p>{reminder.eligible ? "There is no available extension that fits the next booking, cleaning buffer, and closing time." : reminder.reason}</p></div>}
        <p className={styles.note}>One reminder per paid booking, at 10 AM in On Par’s time zone. Same-day purchases after 10 AM follow their paid confirmation by at least 5 minutes.</p>
        {stage === "paid" && choice && <div className={styles.paymentText}><h3>Updated confirmation text</h3><p className={styles.receipt}>{previewExtensionReceipt(source, choice, running)}</p></div>}
      </section>
      <section ref={guestPageRef} className={styles.guestPage} aria-label="Guest add-time page"><header><Image src={VENUE_LOGO_URL} alt="On Par Entertainment" width={220} height={44} />
        {stage !== "message" && stage !== "paid" && <button className={styles.back} type="button" onClick={() => go(stage === "hours" ? "message" : "hours")}>Go back</button>}</header>
        {stage === "message" ? <div className={styles.intro}><p className={styles.eyebrow}>Your paid reservation</p><h2>{source.resourceName}</h2><p className={styles.time}>{formatTimeRange(source.startsAt, source.endsAt)}</p>
          <p>Saturday, December 5</p><p>{source.status === "cancelled" ? "This booking is cancelled." : "Your booking is confirmed."}</p><button className={styles.cta} type="button" onClick={() => go("hours")} disabled={!canOffer}>See available extra time</button></div> :
        stage === "hours" ? <div className={styles.content}><p className={styles.eyebrow}>Keep the night going</p><h2>Add more time</h2><p>{source.resourceName} · Saturday, December 5</p><p className={styles.time}>Currently {formatTimeRange(source.startsAt, source.endsAt)}</p>
          <p className={styles.copy}>Keep your room and start time. Add full hours to the end of your reservation and pay only the difference.</p>
          <fieldset className={styles.hours}><legend>Choose extra time</legend>{choices.map(c => <label key={c.hours} className={`${styles.hour} ${!c.available ? styles.unavailable : ""} ${selected === c.hours ? styles.selected : ""}`}>
            <input type="radio" name="extra-time" disabled={!c.available} checked={selected === c.hours} onChange={() => setSelected(c.hours)} />
            <span><strong>+{c.hours} hour{c.hours === 1 ? "" : "s"}</strong><small>{c.available ? `New time: ${formatTimeRange(source.startsAt, c.endsAt)}` : c.reason}</small></span><b>{c.available ? formatMoney(c.priceCents) : "Unavailable"}</b>
          </label>)}</fieldset>
          {!choices.some(c => c.available) && <p className={styles.error}>Extra time isn’t available for this booking. Your original reservation is unchanged.</p>}
          {choice && <dl className={styles.summary}><div><dt>Additional payment</dt><dd>{formatMoney(choice.priceCents)}</dd></div><div><dt>New reservation time</dt><dd>{formatTimeRange(source.startsAt, choice.endsAt)}</dd></div></dl>}
          <button className={styles.cta} type="button" disabled={!choice} onClick={mockCheckout}>{choice ? `Continue to payment · ${formatMoney(choice.priceCents)}` : "Choose available extra time"}</button>
          <p className={styles.note}>Continue directly to secure GoTab checkout. Nothing changes until payment is verified, then you’ll receive an updated confirmation text. No refunds.</p>
        </div> : stage === "payment" && choice ? <div className={styles.content}><p className={styles.eyebrow}>Local checkout simulation</p><h2>GoTab checkout</h2><p className={styles.copy}>The live flow would open your custom GoTab payment page directly, without sending another payment-link text.</p><p>Complete payment within 10 minutes to add {choice.hours} hour{choice.hours === 1 ? "" : "s"} to {source.resourceName}.</p>
          <dl className={styles.summary}><div><dt>Additional payment</dt><dd>{formatMoney(choice.priceCents)}</dd></div><div><dt>After payment</dt><dd>{formatTimeRange(source.startsAt, choice.endsAt)}</dd></div></dl>
          <p className={styles.note}>Your original reservation stays confirmed while you check out.</p>
          <fieldset className={styles.simulation}><legend>Preview controls — no payment is taken</legend><button type="button" onClick={() => { setBookingUpdate({endsAt:choice.endsAt, durationMinutes:source.durationMinutes + choice.hours * 60, priceCents:source.priceCents + choice.priceCents}); setPaidReceipt(choice); go("paid"); }}>Simulate verified payment</button><button type="button" onClick={() => go("expired")}>Simulate 10-minute expiry</button><button type="button" onClick={() => go("changed")}>Simulate availability change</button></fieldset>
        </div> : stage === "paid" && choice ? <div className={styles.content}><p className={styles.successLabel}>Extra time confirmed</p><h2>More time, same room.</h2><p>{source.resourceName} · Saturday, December 5</p><p className={styles.time}>{formatTimeRange(source.startsAt, choice.endsAt)}</p><p className={styles.copy}>{running ? "The extra time would be added to the current Singa timer. No new check-in is needed." : "Your reservation would be updated on the staff calendar. Your room would not start until you check in."}</p><p>An updated confirmation would be sent to your phone.</p><p className={styles.note}>Local preview: no real reservation, payment, message, or Singa timer was changed.</p></div> :
        <div className={styles.content}><p className={styles.eyebrow}>{stage === "expired" ? "Checkout expired" : "Availability changed"}</p><h2>Your original booking is safe.</h2><p className={styles.copy}>No additional time was purchased. Your original reservation remains {formatTimeRange(source.startsAt, source.endsAt)}.</p><p>{stage === "expired" ? "The unpaid extension hold would be released and the unpaid GoTab tab voided using the existing expiry process." : "A fresh conflict check would prevent an unavailable extension from opening a payment link."}</p><button className={styles.cta} type="button" onClick={() => go("hours")}>Check extra time again</button></div>}
      </section>
    </div>
  </main>;
}
