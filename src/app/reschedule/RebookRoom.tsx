"use client";

import { useEffect, useState } from "react";
import { Check, ChevronDown, Mic2 } from "lucide-react";
import { BrandedCalendar } from "@/components/ui/BrandedCalendar";
import type { RebookingReceipt, RebookingRoom } from "@/lib/booking/royal-rebooking";
import { formatDateLabel, formatTimeRange } from "@/lib/format";
import { operatingDayInVenue, VENUE_TIMEZONE } from "@/lib/venue-time";
import styles from "./rebook.module.css";

type Options = { day: string; rooms: RebookingRoom[]; preview?: boolean };
type Result = Options & { receipt?: RebookingReceipt; error?: string };
const periods = ["Daytime", "Evening", "Late night"];
const hour = new Intl.DateTimeFormat("en-US", { timeZone: VENUE_TIMEZONE, hourCycle: "h23", hour: "numeric" });
function period(iso: string) {
  const h = Number(hour.format(new Date(iso)));
  return h < 17 ? 0 : h < 20 ? 1 : 2;
}

async function request(day: string | undefined, selection?: { room: string; startsAt: string }, signal?: AbortSignal) {
  const response = await fetch("/api/reschedule", {
    method: "POST", signal, cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      token: window.location.hash.slice(1), action: selection ? "confirm" : "options", day, ...selection,
    }),
  });
  return { status: response.status, result: await response.json() as Result };
}

export function RebookRoom() {
  const [options, setOptions] = useState<Options>();
  const [earliest, setEarliest] = useState("");
  const [day, setDay] = useState<string>();
  const [roomCode, setRoomCode] = useState("RR");
  const [group, setGroup] = useState(1);
  const [start, setStart] = useState("");
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<RebookingReceipt>();
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    request(day, undefined, abort.signal).then(({ result }) => {
      if (abort.signal.aborted) return;
      if (result.error) return setError(result.error);
      if (result.receipt) return setReceipt(result.receipt);
      setEarliest(previous => previous || result.day);
      setOptions(result);
    }).catch(() => {
      if (!abort.signal.aborted) setError("We couldn't load the schedule. Please refresh to try again.");
    });
    return () => abort.abort();
  }, [day, refresh]);

  const room = options?.rooms.find(r => r.code === roomCode) ?? options?.rooms[0];
  const groups = periods.map((_, i) => room?.slots.filter(s => period(s.startsAt) === i) ?? []);
  const active = groups[group].length ? group : groups.findIndex(slots => slots.length);

  async function confirm() {
    if (!options || !room || !start || busy) return;
    setBusy(true);
    setError("");
    try {
      const { status, result } = await request(options.day, { room: room.code, startsAt: start });
      if (result.receipt) return setReceipt(result.receipt);
      setError(result.error || "Please refresh to check your reservation.");
      if (status === 409) {
        setReview(false);
        setOptions(undefined);
        setStart("");
        setRefresh(n => n + 1);
      }
    } catch {
      setError("We lost the connection. Refresh to see whether your reservation was saved.");
    } finally {
      setBusy(false);
    }
  }

  const selection = receipt ?? (start && room ? {
    room: room.name, startsAt: start, endsAt: new Date(Date.parse(start) + 3600000).toISOString(),
  } : null);
  const preview = options?.preview;
  const warning = error && <p className={styles.error} role="alert">{error}{" "}
    <button type="button" onClick={() => window.location.reload()}>Refresh</button>
  </p>;

  if (selection && (review || receipt)) {
    return (
      <section className={styles.review}>
        <h2>{receipt ? (preview ? "Preview complete" : "Your room is confirmed") : "Review your new time"}</h2>
        <strong>{selection.room}</strong>
        <p>{formatDateLabel(operatingDayInVenue(selection.startsAt))}</p>
        <p>{formatTimeRange(selection.startsAt, selection.endsAt)} ET</p>
        <div className={styles.total}>Amount due <b>$0.00</b></div>
        {receipt ? <>
          <p>{preview ? "Preview only. No booking was made and no text was sent." :
            "Check in up to 5 minutes early with your booking phone number at the kiosk in the public karaoke space."}</p>
          {preview && <button className={styles.back} onClick={() => window.location.reload()}>Restart preview</button>}
        </> : <>
          <p>This is a one-time change. Your selection is final once confirmed.</p>
          {warning}
          <button className={styles.primary} disabled={busy} onClick={confirm}>
            {busy ? "Confirming..." : "Confirm reservation"}
          </button>
          <button className={styles.back} disabled={busy} onClick={() => { setReview(false); setError(""); }}>Edit selection</button>
        </>}
      </section>
    );
  }

  if (!options || !room) return warning || <p className={styles.loading} role="status">Checking availability...</p>;
  return (
    <section className={styles.form}>
      <div className={styles.original}>
        <span>Original reservation</span>
        <strong>Royal Room &middot; May 2, 2026</strong>
      </div>
      {warning}
      <div className={styles.pickers}>
        <BrandedCalendar date={options.day} label="New date" minDate={earliest}
          onChange={value => {
            if (value === options.day) return;
            setError(""); setOptions(undefined); setDay(value); setStart(""); setRoomCode("RR");
          }} />
        <label className={styles.room}>
          <Mic2 size={19} />
          <span>Room</span>
          <select aria-label="Room" value={room.code} onChange={event => {
            setRoomCode(event.target.value); setStart(""); setError("");
          }}>
            {options.rooms.map(r => <option key={r.code} value={r.code}>{r.name} (up to {r.capacity})</option>)}
          </select>
          <ChevronDown size={18} />
        </label>
      </div>
      <p className={styles.note}>{options.rooms.length === 1
        ? "Only the Royal Room is covered on this date."
        : "Your original payment covers any room listed for this date."}</p>
      <div className={styles.heading}><h2>Start time</h2><span>1 hour &middot; Eastern time</span></div>
      {active < 0 ? <p>No times left for this room. Try another date or room.</p> : <>
        <div className={styles.periods}>
          {periods.map((label, i) => <button key={label} disabled={!groups[i].length} aria-pressed={active === i}
            onClick={() => { setGroup(i); setStart(""); }}>{label}</button>)}
        </div>
        <div className={styles.slots}>
          {groups[active].map(slot => <button key={slot.startsAt} aria-pressed={slot.startsAt === start}
            onClick={() => setStart(slot.startsAt)}>{slot.label}</button>)}
        </div>
      </>}
      <p className={styles.note}>Choose a time at least 24 hours ahead. Guests must be 21+ after 10 PM on Fridays and Saturdays.</p>
      <div className={styles.total}>
        <span><Check size={18} /> Already paid</span>
        <strong>$0.00 due</strong>
      </div>
      <button className={styles.primary} disabled={!selection} onClick={() => {
        setReview(true); setError(""); window.scrollTo(0, 0);
      }}>Review reservation</button>
      {preview && <p className={styles.preview}>Local preview &middot; Sample times only</p>}
    </section>
  );
}
