"use client";

import { useEffect, useState } from "react";
import { format, parseISO } from "date-fns";
import Image from "next/image";
import { BellRing } from "lucide-react";
import { VENUE_LOGO_URL, VENUE_NAME } from "@/lib/constants";
import { formatTimeRange } from "@/lib/format";

type CheckInResult = {
  resourceName: string;
  guestName: string;
  sessionCode: string;
  durationMinutes: number;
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
  durationMinutes: number;
  remainingMinutes: number;
  canCheckIn: boolean;
  reason: string;
};

type LookupResult = {
  contact: string;
  matches: KioskReservationMatch[];
};

export default function KaraokeCheckInPage() {
  const [contact, setContact] = useState("");
  const [lookup, setLookup] = useState<LookupResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [startingId, setStartingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CheckInResult | null>(null);
  const [helpBusy, setHelpBusy] = useState(false);
  const [helpSent, setHelpSent] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      setContact(params.get("phone") ?? params.get("email") ?? "");
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  function bookNowHref() {
    const params = new URLSearchParams({
      venue: "On Par Bar",
      date: new Date().toISOString().slice(0, 10),
      guests: "1",
    });
    const nextContact = lookup?.contact ?? contact.trim();
    if (nextContact) params.set("phone", nextContact);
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
      body: JSON.stringify({ action: "lookup", contact }),
    });
    const body = await res.json();
    setLoading(false);

    if (!res.ok) {
      setError(body.error ?? "Lookup failed");
      return;
    }

    setLookup({
      contact: body.contact ?? contact.trim(),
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
        contact: lookup?.contact ?? contact,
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
    setContact("");
    setLookup(null);
    setResult(null);
    setError(null);
    setStartingId(null);
  }

  async function requestHelp() {
    setHelpBusy(true);
    setError(null);
    const response = await fetch("/api/help-alerts", { method: "POST" });
    const body = (await response.json()) as { error?: string };
    setHelpBusy(false);
    if (!response.ok) {
      setError(body.error ?? "Could not alert staff. Please visit the front desk.");
      return;
    }
    setHelpSent(true);
  }

  return (
    <div className="checkin-page">
      <header className="checkin-header">
        <Image
          src={VENUE_LOGO_URL}
          alt={VENUE_NAME}
          width={220}
          height={56}
          className="checkin-logo"
          priority
        />
        <h1>Karaoke check-in</h1>
        <p>Enter the phone number used for your booking.</p>
      </header>

      {!result ? (
        <>
          <form className="checkin-form" onSubmit={handleLookup}>
            <label>
              Phone number
              <input
                type="tel"
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                placeholder="330-990-6663"
                autoComplete="tel"
                required
              />
            </label>
            {error && <p className="form-error">{error}</p>}
            <button type="submit" className="customer-cta" disabled={loading}>
              {loading ? "Looking..." : "Find my booking"}
            </button>
            <p className="checkin-note">
              Your room can start at your reservation time. Staff can help at
              the desk if anything looks off.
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
                            {format(parseISO(match.startsAt), "EEE MMM d")} -{" "}
                            {formatTimeRange(match.startsAt, match.endsAt)}
                          </p>
                        </div>
                        <p className="checkin-match-status">
                          {match.reason} - {match.durationMinutes} min booked
                        </p>
                        <button
                          type="button"
                          className="customer-cta"
                          disabled={!match.canCheckIn || startingId !== null}
                          onClick={() => startRoom(match.id)}
                        >
                          {startingId === match.id
                            ? "Starting..."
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
                  Use another number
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
            {result.durationMinutes} minutes booked
          </p>
          <div className="checkin-code-display" aria-label="Room code">
            {result.sessionCode}
          </div>
          <p className="checkin-instruction">
            Enter this 4-character code on the <strong>room iPad</strong> to
            start karaoke.
            {result.alreadyCheckedIn
              ? " (You were already checked in - here's your active code.)"
              : " We also texted it to your phone."}
          </p>
          <button type="button" className="customer-cta" onClick={reset}>
            Check in another guest
          </button>
        </section>
      )}

      <section className="checkin-help">
        <p>Having trouble with check-in?</p>
        <button
          type="button"
          disabled={helpBusy || helpSent}
          onClick={requestHelp}
        >
          <BellRing size={18} />
          {helpSent
            ? "Staff have been alerted"
            : helpBusy
              ? "Alerting staff..."
              : "Need help? Call a staff member"}
        </button>
      </section>
    </div>
  );
}
