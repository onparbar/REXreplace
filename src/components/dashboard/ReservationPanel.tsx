"use client";

import { useCallback, useEffect, useState } from "react";
import { differenceInMinutes, format, parseISO } from "date-fns";
import { Copy, ExternalLink, Minus, Plus, Power, ShieldCheck, Trash2, X } from "lucide-react";
import {
  normalizeSingaCode,
  SINGA_ADMIN_URL,
  SINGA_CODE_LENGTH,
  SINGA_EARLY_CHECKIN_MINUTES,
  singaEarliestCheckInAt,
  singaDurationFromReservation,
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
import { parseVipPackage } from "@/lib/vip-package";
import { cn } from "@/lib/utils";
import { formatVenueTime, reservationDayInVenue } from "@/lib/venue-time";

type Props = {
  reservation: Reservation | null;
  onClose: () => void;
  onUpdated: () => void;
};

function isStaffSessionCode(code?: string | null): boolean {
  return code === "STAFF" || Boolean(code?.startsWith("STAFF:"));
}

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
  const [adjustMinutesValue, setAdjustMinutesValue] = useState("");
  const [managerCode, setManagerCode] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadSinga = useCallback(async () => {
    if (!reservation) return;
    const res = await fetch(`/api/reservations/${reservation.id}/singa`);
    const body = (await res.json()) as { sessions: SingaSession[] };
    setSessions(body.sessions ?? []);
    const latest = body.sessions?.[0];
    if (
      latest &&
      !isStaffSessionCode(latest.sessionCode) &&
      latest.sessionCode !== "ENDED"
    ) {
      setLatestCode(latest.sessionCode);
    } else {
      setLatestCode(null);
    }
  }, [reservation]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadSinga();
      setMessage(null);
      setCustomCode("");
      setAdjustMinutesValue("");
      setManagerCode("");
      setShowManual(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadSinga, reservation?.id]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  if (!reservation) return null;

  const reservationId = reservation.id;
  const isKaraoke = reservation.bookingType === "karaoke";
  const now = new Date(nowMs);
  const activeSession =
    sessions.find((session) => isSessionLive(session, now)) ?? null;
  const remainingAtCheckIn = singaDurationFromReservation(
    reservation.startsAt,
    reservation.endsAt,
    now,
  );
  const earliestCodeAt = singaEarliestCheckInAt(reservation.startsAt);
  const beforeStart = now < parseISO(reservation.startsAt);
  const tooEarlyForCode = now < earliestCodeAt;
  const liveRemainingSeconds = activeSession
    ? Math.max(
        0,
        Math.floor(
          (parseISO(activeSession.expiresAt).getTime() - nowMs) / 1000,
        ),
      )
    : 0;
  const checkInAvailabilityText =
    remainingAtCheckIn < 5
      ? "Booking ended or under 5 min left"
      : tooEarlyForCode
        ? `Available at ${formatVenueTime(earliestCodeAt)}`
        : beforeStart
          ? `${remainingAtCheckIn} min if started now`
          : `${remainingAtCheckIn} min`;
  const adjustMinutes = Math.floor(Number(adjustMinutesValue));
  const hasAdjustMinutes =
    adjustMinutesValue.trim() !== "" && Number.isFinite(adjustMinutes);
  const canAdjustMinutes =
    hasAdjustMinutes && adjustMinutes >= 1 && adjustMinutes <= 480 && !busy;
  const selectedVipPackage = parseVipPackage(reservation.vipAddon);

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
      `Generated ${body.remainingMinutes} min code ${body.session.sessionCode} (guest enters on iPad)`,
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
    managerCode?: string;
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
      setMessage("Room turned off");
      return;
    }
    const staffStarted =
      body.staffStarted === true ||
      isStaffSessionCode(body.session?.sessionCode);
    if (staffStarted) {
      setLatestCode(null);
      setMessage("Staff timer updated");
      return;
    }
    setLatestCode(body.session.sessionCode);
    setManagerCode("");
    setMessage(
      body.managerOverride
        ? `Manager override applied - new code: ${body.session.sessionCode}`
        : `New code: ${body.session.sessionCode}`,
    );
  }

  function copyCode() {
    if (!latestCode) return;
    void navigator.clipboard.writeText(latestCode);
    setMessage("Code copied");
  }

  async function deleteBlock() {
    const ok = window.confirm(
      "Delete this calendar block? This cannot be undone.",
    );
    if (!ok) return;

    setBusy(true);
    setMessage(null);
    const res = await fetch(`/api/reservations/${reservationId}`, {
      method: "DELETE",
    });
    const body = (await res.json()) as { error?: string };
    setBusy(false);
    if (!res.ok) {
      setMessage(body.error ?? "Could not delete block");
      return;
    }

    onUpdated();
    onClose();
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
          {format(parseISO(reservation.startsAt), "EEE MMM d")} -{" "}
          {formatTimeRange(reservation.startsAt, reservation.endsAt)}
        </dd>
        <dt>Guests</dt>
        <dd>{reservation.partySize}</dd>
        <dt>Contact</dt>
        <dd className="detail-contact">
          {reservation.guestPhone ? <span>{reservation.guestPhone}</span> : null}
          {reservation.guestEmail ? <span>{reservation.guestEmail}</span> : null}
          {!reservation.guestPhone && !reservation.guestEmail ? "-" : null}
        </dd>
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
            <dt>VIP package</dt>
            <dd>
              {selectedVipPackage ? (
                <div className="staff-vip-package">
                  {selectedVipPackage.items.map((item) => (
                    <span key={`${item.category}-${item.code}`}>
                      <strong>{item.quantity}x {item.label}</strong>
                      <small>{formatMoney(item.totalCents)}</small>
                    </span>
                  ))}
                  {selectedVipPackage.spendSubtotalCents !== undefined && (
                    <span>
                      <strong>Spend subtotal</strong>
                      <small>
                        {formatMoney(selectedVipPackage.spendSubtotalCents)}
                      </small>
                    </span>
                  )}
                  {selectedVipPackage.salesTaxCents !== undefined && (
                    <span>
                      <strong>Sales tax (6.75%)</strong>
                      <small>{formatMoney(selectedVipPackage.salesTaxCents)}</small>
                    </span>
                  )}
                  {selectedVipPackage.gratuityCents !== undefined && (
                    <span>
                      <strong>VIP gratuity (20%)</strong>
                      <small>{formatMoney(selectedVipPackage.gratuityCents)}</small>
                    </span>
                  )}
                  <span>
                    <strong>Total</strong>
                    <small>{formatMoney(selectedVipPackage.totalCents)}</small>
                  </span>
                </div>
              ) : reservation.vipAddon ? (
                <span className="addon-badge">
                  {vipAddonLabel(reservation.vipAddon)}
                </span>
              ) : reservation.vipBookingKind === "event" ? (
                <span className="addon-badge muted">Event (no add-on)</span>
              ) : (
                    "-"
              )}
            </dd>
          </>
        )}
      </dl>

      {(reservation.gotabTabUuid || reservation.gotabSyncStatus) && (
        <p className="section-note">
          GoTab: {reservation.gotabTabUuid ?? "-"}
          {reservation.gotabSyncStatus
            ? ` - ${reservation.gotabSyncStatus.replace(/_/g, " ")}`
            : ""}
        </p>
      )}

      <section className="singa-section">
        <h3>Calendar block</h3>
        <button
          type="button"
          className="btn danger full delete-block-button"
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            gap: "0.4rem",
          }}
          disabled={busy}
          onClick={deleteBlock}
        >
          <Trash2 size={16} /> Delete block
        </button>
      </section>

      <section className="singa-section">
        <h3>GoTab</h3>
        <p className="section-note">
          Sync is a backup for local testing or a missed webhook. Paid GoTab matches become visible on the schedule.
        </p>
        <div className="panel-actions">
          <button
            type="button"
            className="btn secondary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const day = reservationDayInVenue(reservation.startsAt);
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
            Sync paid GoTab tabs
          </button>
        </div>
      </section>

      {isKaraoke && (
        <section className="singa-section">
          <h3>Singa - {reservation.resourceName}</h3>
          <p className="section-note">
            Guests can self check-in at <strong>/checkin</strong> on the lobby
            tablet. Codes can start up to {SINGA_EARLY_CHECKIN_MINUTES} minutes
            early. The generated duration uses the reservation time remaining,
            the actual early-arrival minutes, and a 1-minute room buffer.
          </p>

          {!activeSession && (
            <div className="checkin-remaining-box">
              <p className="checkin-remaining-label">Time available at check-in</p>
              <p className="checkin-remaining-value">{checkInAvailabilityText}</p>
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
                  className="btn primary compact"
                  disabled={busy || tooEarlyForCode || remainingAtCheckIn < 5}
                  onClick={checkInWithCode}
                >
                  Generate new code for remaining time
                </button>
                <div className="room-live-adjust-custom">
                  <button
                    type="button"
                    className="btn secondary compact"
                    disabled={!canAdjustMinutes}
                    onClick={() =>
                      sessionAction({ adjustMinutes: -adjustMinutes })
                    }
                    aria-label={`Subtract custom minutes from ${reservation.resourceName}`}
                  >
                    <Minus size={14} />
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={480}
                    step={5}
                    inputMode="numeric"
                    value={adjustMinutesValue}
                    disabled={busy}
                    placeholder="Min"
                    aria-label={`Adjust minutes for ${reservation.resourceName}`}
                    onChange={(event) =>
                      setAdjustMinutesValue(event.target.value)
                    }
                  />
                  <button
                    type="button"
                    className="btn secondary compact"
                    disabled={!canAdjustMinutes}
                    onClick={() =>
                      sessionAction({ adjustMinutes })
                    }
                    aria-label={`Add custom minutes to ${reservation.resourceName}`}
                  >
                    <Plus size={14} />
                  </button>
                </div>
                <div className="manager-override-row">
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    value={managerCode}
                    disabled={busy}
                    placeholder="Manager PIN"
                    aria-label="Manager override PIN"
                    onChange={(event) => setManagerCode(event.target.value)}
                  />
                  <button
                    type="button"
                    className="btn secondary compact"
                    disabled={!canAdjustMinutes || managerCode.length !== 4}
                    onClick={() =>
                      sessionAction({ adjustMinutes, managerCode })
                    }
                  >
                    <ShieldCheck size={14} /> Override +{hasAdjustMinutes ? adjustMinutes : 0}
                  </button>
                </div>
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
                disabled={busy || tooEarlyForCode || remainingAtCheckIn < 5}
                onClick={checkInWithCode}
              >
                Generate new code for remaining time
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
                  tooEarlyForCode ||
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
