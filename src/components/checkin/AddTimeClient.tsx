"use client";

import Image from "next/image";
import { useCallback, useEffect, useState } from "react";
import { VENUE_HOME_URL, VENUE_LOGO_URL } from "@/lib/constants";
import { formatMoney, formatTimeRange } from "@/lib/format";
import type { ReservationDayExtensionChoice } from "@/lib/booking/reservation-day-extension-preview";
import styles from "./reservation-day-text-preview.module.css";

type Options = { roomName: string; date: string; time: string; startsAt: string; choices: ReservationDayExtensionChoice[]; resumeUrl: string | null };

export function AddTimeClient({ reservationId, token }: { reservationId: string; token: string }) {
  const [options, setOptions] = useState<Options | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    setLoading(true); setSelected(null); setError("");
    try {
      const result = await fetch(`/api/add-time?${new URLSearchParams({ id: reservationId, token })}`, { cache: "no-store" });
      const body = await result.json();
      if (!result.ok) throw new Error(body.error || "Could not load extra time");
      setOptions(body);
    } catch (failure) { setOptions(null); setError(failure instanceof Error ? failure.message : "Could not load extra time"); }
    finally { setLoading(false); }
  }, [reservationId, token]);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  const choice = options?.choices.find(c => c.hours === selected && c.available);
  async function checkout() {
    if (!choice || busy) return;
    setBusy(true); setError("");
    try {
      const result = await fetch("/api/add-time", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: reservationId, token, hours: choice.hours }) });
      const body = await result.json();
      if (!result.ok || !body.payUrl) throw new Error(body.error || "Could not open checkout");
      window.location.assign(body.payUrl);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Could not open checkout"); setBusy(false); }
  }
  return <main className={`${styles.page} ${styles.livePage}`}><section className={styles.guestPage} aria-label="Add karaoke time">
    <header><a href={VENUE_HOME_URL} aria-label="On Par home"><Image src={VENUE_LOGO_URL} alt="On Par Entertainment" width={220} height={44} priority /></a></header>
    <div className={styles.content}><p className={styles.eyebrow}>Keep the night going</p><h1 className={styles.liveTitle}>Add more time</h1>
      {loading ? <p role="status">Checking your reservation and available extra time…</p> : options && <>
        <p>{options.roomName} · {options.date}</p><p className={styles.time}>Currently {options.time}</p>
        <p className={styles.copy}>Keep your room and start time. Add full hours to the end of your reservation and pay only the difference.</p>
        <fieldset className={styles.hours} disabled={busy}><legend>Choose extra time</legend>{options.choices.map(c => <label key={c.hours} className={`${styles.hour} ${!c.available ? styles.unavailable : ""} ${selected === c.hours ? styles.selected : ""}`}>
          <input type="radio" name="hours" disabled={!c.available} checked={selected === c.hours} onChange={() => setSelected(c.hours)} />
          <span><strong>+{c.hours} hour{c.hours === 1 ? "" : "s"}</strong><small>{c.available ? `New time: ${formatTimeRange(options.startsAt, c.endsAt)}` : c.reason}</small></span><b>{c.available ? formatMoney(c.priceCents) : "Unavailable"}</b>
        </label>)}</fieldset>
        {choice && <dl className={styles.summary}><div><dt>Additional payment</dt><dd>{formatMoney(choice.priceCents)}</dd></div><div><dt>New reservation time</dt><dd>{formatTimeRange(options.startsAt, choice.endsAt)}</dd></div></dl>}
        {options.resumeUrl ? <a className={styles.cta} href={options.resumeUrl}>Resume secure checkout</a> : <button className={styles.cta} type="button" disabled={!choice || busy} onClick={checkout}>{busy ? "Opening secure checkout…" : choice ? `Continue to payment · ${formatMoney(choice.priceCents)}` : "Choose available extra time"}</button>}
        <p className={styles.note}>Up to 3 hours total, subject to availability and closing time. Nothing changes until payment is verified. Your updated confirmation will be texted to your booking phone number. No refunds.</p>
      </>}
      {error && <p className={styles.error} role="alert">{error}</p>}
      {!loading && <button type="button" className={styles.back} disabled={busy} onClick={() => void load()}>Refresh availability</button>}
    </div></section></main>;
}
