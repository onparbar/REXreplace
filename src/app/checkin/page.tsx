"use client";

import { useState } from "react";
import { format, parseISO } from "date-fns";
import { VENUE_LOGO_URL, VENUE_NAME } from "@/lib/constants";
import { formatTimeRange } from "@/lib/format";

type CheckInResult = {
  resourceName: string;
  guestName: string;
  sessionCode: string;
  remainingMinutes: number;
  endsAt: string;
  alreadyCheckedIn: boolean;
};

type KioskReservationMatch = {
  id: string;
  resourceName: string;
  guestName: string;
  startsAt: string;
  endsAt: string;
  paymentStatus: string;
  status: string;
  remainingMinutes: number;
  canCheckIn: boolean;
  reason: string;
};

type LookupResult = {
  email: string;
  matches: KioskReservationMatch[];
};

export default function KaraokeCheckInPage() {
  const [email, setEmail] = useState("");
  const [lookup, setLookup] = useState<LookupResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [startingId, setStartingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CheckInResult | null>(null);

  function bookNowHref() {
    const params = new URLSearchParams({
      venue: "On Par Bar",
      date: new Date().toISOString().slice(0, 10),
      guests: "1",
    });
    const nextEmail = lookup?.email ?? email.trim();
    if (nextEmail) params.set("email", nextEmail);
    return `/?${params.toString()}#Karaoke%20Rooms`;
  }

  async function handleLookup(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setResult(null);
    setLookup(null);

    const res = await fetch("/api/checkin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "lookup", email }),
    });
    const body = await res.json();
    setLoading(false);

    if (!res.ok) {
      setError(body.error ?? "Lookup failed");
      return;
    }

    setLookup({
      email: body.email ?? email.trim(),
      matches: body.matches ?? [],
    });
  }

  async function startRoom(reservationId: string) {
    setStartingId(reservationId);
    setError(null);

    const res = await fetch("/api/checkin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "checkin",
        email: lookup?.email ?? email,
        reservationId,
      }),
    });
    const body = await res.json();
    setStartingId(null);

    if (!res.ok) {
      setError(body.error ?? "Check-in failed");
      return;
    }

    setResult(body as CheckInResult);
  }

  function reset() {
    setEmail("");
    setLookup(null);
    setResult(null);
    setError(null);
    setStartingId(null);
  }

  return (
    <div className="checkin-page">
      <header className="checkin-header">
        <img src={VENUE_LOGO_URL} alt={VENUE_NAME} className="checkin-logo" />
        <h1>Karaoke check-in</h1>
        <p>Enter the email used for your booking.</p>
      </header>

      {!result ? (
        <>
          <form className="checkin-form" onSubmit={handleLookup}>
            <label>
              Email
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                autoComplete="email"
                required
              />
            </label>
            {error && <p className="form-error">{error}</p>}
            <button type="submit" className="customer-cta" disabled={loading}>
              {loading ? "Looking…" : "Find my booking"}
            </button>
            <p className="checkin-note">
              Your timer starts when you check in — not when you booked. If you
              arrive late, you only get the time left until your reservation ends.
            </p>
          </form>

          {lookup && (
            <section className="checkin-matches" aria-live="polite">
              {lookup.matches.length > 0 ? (
                <>
                  <h2>
                    {lookup.matches.length === 1
                      ? "We found your booking"
                      : "Choose your booking"}
                  </h2>
                  <div className="checkin-match-list">
                    {lookup.matches.map((match) => (
                      <article key={match.id} className="checkin-match-card">
                        <div>
                          <p className="checkin-guest">{match.guestName}</p>
                          <h3>{match.resourceName}</h3>
                          <p className="checkin-match-time">
                            {format(parseISO(match.startsAt), "EEE MMM d")} ·{" "}
                            {formatTimeRange(match.startsAt, match.endsAt)}
                          </p>
                        </div>
                        <p className="checkin-match-status">
                          {match.reason}
                          {match.canCheckIn && match.remainingMinutes > 0
                            ? ` · ${match.remainingMinutes} min left`
                            : ""}
                        </p>
                        <button
                          type="button"
                          className="customer-cta"
                          disabled={!match.canCheckIn || startingId !== null}
                          onClick={() => startRoom(match.id)}
                        >
                          {startingId === match.id
                            ? "Starting…"
                            : match.canCheckIn
                              ? "Start this room"
                              : "Not ready yet"}
                        </button>
                      </article>
                    ))}
                  </div>
                </>
              ) : (
                <div className="checkin-empty">
                  <h2>No current karaoke booking found</h2>
                  <p>
                    Book a room here at the desk. Your room code appears after
                    payment is complete.
                  </p>
                </div>
              )}

              <div className="checkin-actions">
                <a
                  className="customer-cta checkin-link-button"
                  href={bookNowHref()}
                >
                  Book a karaoke room
                </a>
                <button
                  type="button"
                  className="checkin-secondary"
                  onClick={() => {
                    setLookup(null);
                    setError(null);
                  }}
                >
                  Use another email
                </button>
              </div>
            </section>
          )}
        </>
      ) : (
        <section className="checkin-success">
          <p className="checkin-guest">Hi {result.guestName}</p>
          <h2>{result.resourceName}</h2>
          <p className="checkin-remaining">
            {result.remainingMinutes} minutes · ends{" "}
            {format(parseISO(result.endsAt), "h:mm a")}
          </p>
          <div className="checkin-code-display" aria-label="Room code">
            {result.sessionCode}
          </div>
          <p className="checkin-instruction">
            Enter this 4-character code on the <strong>room iPad</strong> to
            start karaoke.
            {result.alreadyCheckedIn
              ? " (You were already checked in — here's your active code.)"
              : " We also texted it to your phone."}
          </p>
          <button type="button" className="customer-cta" onClick={reset}>
            Check in another guest
          </button>
        </section>
      )}
    </div>
  );
}
