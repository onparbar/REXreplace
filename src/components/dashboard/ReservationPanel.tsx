"use client";

import { useCallback, useEffect, useState } from "react";
import { differenceInMinutes, format, parseISO } from "date-fns";
import { Copy, ExternalLink, X } from "lucide-react";
import {
  normalizeSingaCode,
  SINGA_ADMIN_URL,
  SINGA_CODE_LENGTH,
  singaDurationFromReservation,
} from "@/lib/reservations/codes";
import { SingaPinInput } from "@/components/dashboard/SingaPinInput";
import {
  formatMoney,
  formatTimeRange,
  statusLabel,
} from "@/lib/format";
import type { Reservation, SingaSession } from "@/lib/types/reservation";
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
  const [durationHours, setDurationHours] = useState(2);
  const [customCode, setCustomCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [latestCode, setLatestCode] = useState<string | null>(null);

  const loadSinga = useCallback(async () => {
    if (!reservation) return;
    const res = await fetch(`/api/reservations/${reservation.id}/singa`);
    const body = (await res.json()) as { sessions: SingaSession[] };
    setSessions(body.sessions ?? []);
    if (body.sessions?.[0]) {
      const code = body.sessions[0].sessionCode;
      setLatestCode(code === "STAFF" ? null : code);
    }
  }, [reservation]);

  useEffect(() => {
    loadSinga();
    setMessage(null);
    setCustomCode("");
    if (reservation) {
      const mins = singaDurationFromReservation(
        reservation.startsAt,
        reservation.endsAt,
      );
      setDurationHours(Math.round((mins / 60) * 2) / 2);
    }
  }, [loadSinga, reservation?.id, reservation?.startsAt, reservation?.endsAt]);

  if (!reservation) return null;

  const reservationId = reservation.id;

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

  async function activateRoom(checkIn: boolean) {
    const normalized = normalizeSingaCode(customCode);
    if (!normalized) {
      setMessage(
        `Enter the ${SINGA_CODE_LENGTH}-character code from Singa Admin (Codes tab)`,
      );
      return;
    }

    setBusy(true);
    setMessage(null);
    const durationMinutes = Math.round(durationHours * 60);
    const res = await fetch(
      `/api/reservations/${reservationId}/singa`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          durationMinutes,
          sessionCode: normalized,
          checkIn,
        }),
      },
    );
    const body = await res.json();
    setBusy(false);
    if (!res.ok) {
      setMessage(body.error ?? "Activation failed");
      return;
    }
    setLatestCode(body.session.sessionCode);
    await loadSinga();
    onUpdated();
    setMessage(
      checkIn
        ? "Checked in — guest can enter this code on the room iPad"
        : "Code saved — guest enters it on the room iPad to start",
    );
  }

  async function staffActivatedInAdmin() {
    setBusy(true);
    setMessage(null);
    const durationMinutes = Math.round(durationHours * 60);
    const res = await fetch(`/api/reservations/${reservationId}/singa`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        durationMinutes,
        staffActivated: true,
        checkIn: true,
      }),
    });
    const body = await res.json();
    setBusy(false);
    if (!res.ok) {
      setMessage(body.error ?? "Update failed");
      return;
    }
    await loadSinga();
    onUpdated();
    setMessage("Checked in — session started from Singa Admin");
  }

  function copyCode() {
    if (!latestCode) return;
    void navigator.clipboard.writeText(latestCode);
    setMessage("Code copied");
  }

  const isKaraoke = reservation.bookingType === "karaoke";
  const activeSession = sessions[0];
  const bookingMinutes = differenceInMinutes(
    parseISO(reservation.endsAt),
    parseISO(reservation.startsAt),
  );
  const durationPresets = [
    { label: "1 hr", hours: 1 },
    { label: "2 hr", hours: 2 },
    {
      label: `Booking (${Math.round(bookingMinutes / 60)} hr)`,
      hours: Math.round((bookingMinutes / 60) * 2) / 2,
    },
  ];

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
          Create tabs when GoTab product/spot UUIDs are configured.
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
        {reservation.status === "confirmed" && (
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={() => patchReservation({ status: "checked_in" })}
          >
            Check in only
          </button>
        )}
      </div>

      {isKaraoke && (
        <section className="singa-section">
          <h3>Singa · {reservation.resourceName}</h3>
          <p className="section-note singa-warning">
            Codes must come from{" "}
            <a href={SINGA_ADMIN_URL} target="_blank" rel="noreferrer">
              Singa Admin
            </a>
            {" "}(Karaoke Box → Codes → Generate). This app cannot create iPad PINs.
          </p>

          <ol className="singa-steps">
            <li>
              Open Singa Admin → <strong>Codes</strong> → generate a code for{" "}
              <strong>{Math.round(durationHours * 60)} minutes</strong>.
            </li>
            <li>Enter that {SINGA_CODE_LENGTH}-character code below.</li>
            <li>Guest types the same code on the room iPad PIN screen.</li>
          </ol>

          <a
            href={SINGA_ADMIN_URL}
            target="_blank"
            rel="noreferrer"
            className="btn secondary full singa-admin-link"
          >
            <ExternalLink size={16} />
            Open Singa Admin
          </a>

          {latestCode && latestCode !== "STAFF" && (
            <div className="singa-code-display">
              <span className="singa-code">{latestCode}</span>
              <button type="button" className="icon-btn" onClick={copyCode} aria-label="Copy code">
                <Copy size={18} />
              </button>
            </div>
          )}

          {activeSession && (
            <p className="section-note">
              {activeSession.sessionCode === "STAFF"
                ? "Staff activated in Singa Admin · "
                : "Code issued · "}
              {activeSession.durationMinutes} min session
              {activeSession.sessionCode !== "STAFF" && (
                <>
                  {" "}
                  · until {format(parseISO(activeSession.expiresAt), "h:mm a")}
                </>
              )}
            </p>
          )}

          <p className="field-label">Singa Admin code ({SINGA_CODE_LENGTH} characters)</p>
          <SingaPinInput
            value={customCode}
            onChange={setCustomCode}
            disabled={busy}
          />

          <p className="field-label">Code duration in Singa Admin</p>
          <div className="duration-presets">
            {durationPresets.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className={cn(
                  "chip",
                  durationHours === preset.hours && "active",
                )}
                onClick={() => setDurationHours(preset.hours)}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <label className="field">
            <span>Hours (match Singa code duration)</span>
            <input
              type="number"
              min={0.5}
              max={8}
              step={0.5}
              value={durationHours}
              onChange={(e) => setDurationHours(Number(e.target.value))}
            />
          </label>

          <button
            type="button"
            className="btn primary full"
            disabled={busy || customCode.length < SINGA_CODE_LENGTH}
            onClick={() => activateRoom(true)}
          >
            Check in + save code for guest
          </button>
          <button
            type="button"
            className="btn secondary full"
            disabled={busy}
            onClick={staffActivatedInAdmin}
          >
            Already activated in Singa Admin
          </button>
        </section>
      )}

      {message && <p className="panel-message">{message}</p>}
    </aside>
  );
}
