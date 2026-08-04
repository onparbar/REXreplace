"use client";

import { useCallback, useEffect, useState } from "react";
import { differenceInMinutes, format, parseISO } from "date-fns";
import { Copy, ExternalLink, Minus, Plus, Power, X } from "lucide-react";
import {
  normalizeSingaCode,
  SINGA_ADMIN_URL,
  SINGA_CODE_LENGTH,
  singaRemainingMinutes,
} from "@/lib/reservations/codes";
import { isSessionLive } from "@/lib/singa/session-utils";
import { SingaPinInput } from "@/components/dashboard/SingaPinInput";
import {
  formatCountdown,
  formatMoney,
  formatTimeRange,
  statusLabel,
} from "@/lib/format";
import type { Reservation, SingaSession } from "@/lib/types/reservation";
import { vipAddonLabel } from "@/lib/vip-addons";
import { cn } from "@/lib/utils";

type Props = {
  reservation: Reservation | null;
  onClose: () => void;
  onUpdated: () => void;
};

export function ReservationPanel({
  reservation,
  onClose,
  onUpdated,
}: Props) {
  const [sessions, setSessions] = useState<SingaSession[]>([]);
  const [customCode, setCustomCode] = useState("");
  const [showManual, setShowManual] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [latestCode, setLatestCode] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadSinga = useCallback(async () => {
    if (!reservation) return;
    const res = await fetch(`/api/reservations/${reservation.id}/singa`);
    const body = (await res.json()) as { sessions: SingaSession[] };
    setSessions(body.sessions ?? []);
    const latest = body.sessions?.[0];
    if (latest && latest.sessionCode !== "STAFF" && latest.sessionCode !== "ENDED") {
      setLatestCode(latest.sessionCode);
    } else {
      setLatestCode(null);
    }
  }, [reservation]);

  useEffect(() => {
    void loadSinga();
    setMessage(null);
    setCustomCode("");
    setShowManual(false);
  }, [loadSinga, reservation?.id]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  if (!reservation) return null;

  const reservationId = reservation.id;
  const isKaraoke = reservation.bookingType === "karaoke";
  const activeSession = sessions.find((session) => isSessionLive(session, new Date(nowMs))) ?? null;
  const remainingAtCheckIn = singaRemainingMinutes(reservation.endsAt, new Date(nowMs));
  const liveRemainingSeconds = activeSession
    ? Math.max(
        0,
        Math.floor(
          (parseISO(activeSession.expiresAt).getTime() - nowMs) / 1000,
        ),
      )
    : 0;

  async function patchReservation(patch: {
    status?: string;
    paymentStatus?: string;
  }) {
    setBusy(true);
    setMessage(null);
    const res = await fetch(`/api/reservations/${reservationId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const body = await res.json();
    setBusy(false);
    if (!res.ok) {
      setMessage(body.error ?? "Update failed");
      return;
    }
    onUpdated();
    setMessage("Saved");
  }

  async function checkInWithCode() {
    setBusy(true);
    setMessage(null);
    const res = await fetch(`/api/reservations/${reservationId}/singa`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ autoGenerate: true }),
    });
    const body = await res.json();
    setBusy(false);
    if (!res.ok) {
      setMessage(body.error ?? "Check-in failed");
      return;
    }
    setLatestCode(body.session.sessionCode);
    await loadSinga();
    onUpdated();
    setMessage(
      `Checked in — ${body.remainingMinutes} min code ${body.session.sessionCode} (guest enters on iPad)`,
    );
  }

  async function manualActivate() {
    const normalized = normalizeSingaCode(customCode);
    if (!normalized) {
      setMessage(
        `Enter the ${SINGA_CODE_LENGTH}-character code from Singa Admin`,
      );
      return;
    }

    setBusy(true);
    setMessage(null);
    const res = await fetch(`/api/reservations/${reservationId}/singa`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        durationMinutes: remainingAtCheckIn,
        sessionCode: normalized,
        checkIn: true,
      }),
    });
    const body = await res.json();
    setBusy(false);
    if (!res.ok) {
      setMessage(body.error ?? "Activation failed");
      return;
    }
    setLatestCode(body.session.sessionCode);
    await loadSinga();
    onUpdated();
    setMessage("Manual code saved and guest checked in");
  }

  async function sessionAction(payload: {
    adjustMinutes?: number;
    endSession?: boolean;
  }) {
    if (!activeSession) return;
    setBusy(true);
    setMessage(null);
    const res = await fetch(`/api/reservations/${reservationId}/singa`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: activeSession.id, ...payload }),
    });
    const body = await res.json();
    setBusy(false);
    if (!res.ok) {
      setMessage(body.error ?? "Update failed");
      return;
    }
    await loadSinga();
    onUpdated();
    if (payload.endSession) {
      setMessage("Room turned off — stop timer in Singa Admin if iPad is still running");
      return;
    }
    setLatestCode(body.session.sessionCode);
    setMessage(`New code: ${body.session.sessionCode}`);
  }

  function copyCode() {
    if (!latestCode) return;
    void navigator.clipboard.writeText(latestCode);
    setMessage("Code copied");
  }

  return (
    <aside className={cn("reservation-panel", reservation && "open")}>
      <div className="panel-header">
        <div>
          <p className="panel-kicker">{reservation.resourceName}</p>
          <h2>{reservation.guestName}</h2>
          <p className="panel-code">{reservation.confirmationCode}</p>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
          <X size={20} />
        </button>
      </div>

      <dl className="detail-grid">
        <dt>When</dt>
        <dd>
          {format(parseISO(reservation.startsAt), "EEE MMM d")} ·{" "}
          {formatTimeRange(reservation.startsAt, reservation.endsAt)}
        </dd>
        <dt>Guests</dt>
        <dd>{reservation.partySize}</dd>
        <dt>Total</dt>
        <dd>{formatMoney(reservation.priceCents)}</dd>
        <dt>Payment</dt>
        <dd>
          <span className={cn("badge", reservation.paymentStatus)}>
            {reservation.paymentStatus.replace(/_/g, " ")}
          </span>
        </dd>
        <dt>Status</dt>
        <dd>
          <span className={cn("badge", reservation.status)}>
            {statusLabel(reservation.status)}
          </span>
        </dd>
        {reservation.bookingType === "vip" && (
          <>
            <dt>VIP add-on</dt>
            <dd>
              {reservation.vipAddon ? (
                <span className="addon-badge">
                  {vipAddonLabel(reservation.vipAddon)}
                </span>
              ) : reservation.vipBookingKind === "event" ? (
                <span className="addon-badge muted">Event (no add-on)</span>
              ) : (
                "—"
              )}
            </dd>
          </>
        )}
      </dl>

      {(reservation.gotabTabUuid || reservation.gotabSyncStatus) && (
        <p className="section-note">
          GoTab: {reservation.gotabTabUuid ?? "—"}
          {reservation.gotabSyncStatus
            ? ` · ${reservation.gotabSyncStatus.replace(/_/g, " ")}`
            : ""}
        </p>
      )}

      <section className="singa-section">
        <h3>GoTab</h3>
        <p className="section-note">
          Sync pulls today&apos;s tabs from GoTab and marks matching reservations paid.
        </p>
        <div className="panel-actions">
          <button
            type="button"
            className="btn secondary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const day = reservation.startsAt.slice(0, 10);
              const res = await fetch(`/api/gotab/sync?day=${day}`, {
                method: "POST",
              });
              const body = await res.json();
              setBusy(false);
              if (!res.ok) {
                setMessage(body.error ?? "GoTab sync failed");
                return;
              }
              setMessage(
                `GoTab sync: ${body.updated ?? 0} updated, ${body.matched ?? 0} matched`,
              );
              onUpdated();
            }}
          >
            Sync GoTab for this day
          </button>
          <button
            type="button"
            className="btn secondary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const res = await fetch(
                `/api/reservations/${reservationId}/gotab`,
                {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ action: "day_of" }),
                },
              );
              const body = await res.json();
              setBusy(false);
              if (!res.ok) {
                setMessage(body.error ?? "Could not create GoTab tab");
                return;
              }
              setMessage(`Day-of tab created: ${body.tabUuid ?? "ok"}`);
              onUpdated();
            }}
          >
            Create day-of tab
          </button>
        </div>
      </section>

      <div className="panel-actions">
        <button
          type="button"
          className="btn secondary"
          disabled={busy}
          onClick={() => patchReservation({ paymentStatus: "paid" })}
        >
          Mark paid
        </button>
        <button
          type="button"
          className="btn secondary"
          disabled={busy}
          onClick={() => patchReservation({ paymentStatus: "venue_pending" })}
        >
          Pay at venue
        </button>
      </div>

      {isKaraoke && (
        <section className="singa-section">
          <h3>Singa · {reservation.resourceName}</h3>
          <p className="section-note">
            Guests can self check-in at <strong>/checkin</strong> on the lobby
            tablet. The Singa code is created for the time left until{" "}
            {format(parseISO(reservation.endsAt), "h:mm a")} — a 4–5pm slot
            checked in at 4:30 gets 30 minutes, not a full hour.
          </p>

          {!activeSession && (
            <div className="checkin-remaining-box">
              <p className="checkin-remaining-label">Time available at check-in</p>
              <p className="checkin-remaining-value">
                {remainingAtCheckIn >= 5
                  ? `${remainingAtCheckIn} min`
                  : "Booking ended or under 5 min left"}
              </p>
              {differenceInMinutes(new Date(nowMs), parseISO(reservation.startsAt)) >
                0 && (
                <p className="section-note">
                  Guest is{" "}
                  {differenceInMinutes(
                    new Date(nowMs),
                    parseISO(reservation.startsAt),
                  )}{" "}
                  min late
                </p>
              )}
            </div>
          )}

          {activeSession && (
            <div className="session-live-box">
              <p className="session-live-label">Time remaining</p>
              <p className="session-live-countdown" aria-live="polite">
                {formatCountdown(liveRemainingSeconds)}
              </p>
              {latestCode && (
                <div className="singa-code-display">
                  <span className="singa-code">{latestCode}</span>
                  <button type="button" className="icon-btn" onClick={copyCode} aria-label="Copy code">
                    <Copy size={18} />
                  </button>
                </div>
              )}
              <div className="room-live-actions">
                <button
                  type="button"
                  className="btn secondary compact"
                  disabled={busy}
                  onClick={() => sessionAction({ adjustMinutes: -15 })}
                >
                  <Minus size={14} /> 15m
                </button>
                <button
                  type="button"
                  className="btn secondary compact"
                  disabled={busy}
                  onClick={() => sessionAction({ adjustMinutes: 15 })}
                >
                  <Plus size={14} /> 15m
                </button>
                <button
                  type="button"
                  className="btn danger compact"
                  disabled={busy}
                  onClick={() => sessionAction({ endSession: true })}
                >
                  <Power size={14} /> Turn off
                </button>
              </div>
            </div>
          )}

          {!activeSession && (
            <>
              <button
                type="button"
                className="btn primary full"
                disabled={busy || remainingAtCheckIn < 5}
                onClick={checkInWithCode}
              >
                Check in + generate code
              </button>
              <button
                type="button"
                className="btn secondary full"
                disabled={busy}
                onClick={() => setShowManual((open) => !open)}
              >
                {showManual ? "Hide manual code entry" : "Enter code from Singa Admin"}
              </button>
            </>
          )}

          {showManual && !activeSession && (
            <>
              <a
                href={SINGA_ADMIN_URL}
                target="_blank"
                rel="noreferrer"
                className="btn secondary full singa-admin-link"
              >
                <ExternalLink size={16} />
                Open Singa Admin
              </a>
              <p className="field-label">
                Manual code ({SINGA_CODE_LENGTH} characters) for {remainingAtCheckIn} min
              </p>
              <SingaPinInput
                value={customCode}
                onChange={setCustomCode}
                disabled={busy}
              />
              <button
                type="button"
                className="btn secondary full"
                disabled={
                  busy ||
                  customCode.length < SINGA_CODE_LENGTH ||
                  remainingAtCheckIn < 5
                }
                onClick={manualActivate}
              >
                Check in with manual code
              </button>
            </>
          )}
        </section>
      )}

      {message && <p className="panel-message">{message}</p>}
    </aside>
  );
}
