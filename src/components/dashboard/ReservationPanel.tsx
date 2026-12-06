"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { partyRoomAddonLines } from "@/lib/party-room-package";
import { differenceInMinutes, format, parseISO } from "date-fns";
import { CalendarClock, Minus, Play, Plus, Power, ShieldCheck, Trash2, X } from "lucide-react";
import { staffEarlyStartPlan } from "@/lib/booking/staff-early-start-plan";
import { StaffTimeEditor } from "./StaffTimeEditor";
import { canStaffDragReservation } from "@/lib/reservations/staff-reschedule";
import {
  SINGA_EARLY_CHECKIN_MINUTES,
  singaEarliestCheckInAt,
  singaDurationFromReservation,
} from "@/lib/reservations/codes";
import {
  isLegacyRexVipBooking,
  legacyRexVipSelectionLabel,
} from "@/lib/reservations/history";
import { isSessionLive } from "@/lib/singa/session-utils";
import {
  formatCountdown,
  formatMoney,
  formatTimeRange,
  statusLabel,
} from "@/lib/format";
import type { Reservation, SingaSession } from "@/lib/types/reservation";
import { vipAddonLabel } from "@/lib/vip-addons";
import {
  parseVipPackage,
  VIP_GRATUITY_BASIS_POINTS,
  VIP_SALES_TAX_BASIS_POINTS,
} from "@/lib/vip-package";
import { cn } from "@/lib/utils";
import { formatVenueTime, reservationDayInVenue } from "@/lib/venue-time";
import { checkoutStateFromSyncStatus } from "@/lib/gotab/checkout-state";
import { staffBookingDateTime } from "@/lib/reservations/staff-booking-dates";
import { useStaffDetailSheet } from "./useStaffDetailSheet";
import { StaffBookingNotes } from "./StaffBookingNotes";
import { EventHostStartButton } from "./EventHostStartButton";
import { RoomStartBufferOverrideDialog, type BufferStartRequest, type RoomStartApproval } from "./RoomStartBufferOverrideDialog";

type Props = {
  reservation: Reservation | null;
  onClose: () => void;
  onUpdated: () => void;
  onTimesEdited?: (reservation: Reservation) => void;
};

function isStaffSessionCode(code?: string | null): boolean {
  return code === "STAFF" || Boolean(code?.startsWith("STAFF:"));
}

export function ReservationPanel({
  reservation,
  onClose,
  onUpdated,
  onTimesEdited,
}: Props) {
  const [sessions, setSessions] = useState<SingaSession[]>([]);
  const [actionBusy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [adjustMinutesValue, setAdjustMinutesValue] = useState("");
  const [managerCode, setManagerCode] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [editingTime, setEditingTime] = useState<Reservation | null>(null);
  const [savingNotes, setSavingNotes] = useState(false);
  const [earlyConfirmation, setEarlyConfirmation] = useState<string | null>(null);
  const [earlyWarning, setEarlyWarning] = useState<BufferStartRequest | null>(null);
  const busy = actionBusy || savingNotes;
  const panelRef = useRef<HTMLElement | null>(null);
  const mobileSheet = useStaffDetailSheet(panelRef, Boolean(reservation), onClose, busy || Boolean(editingTime));

  const loadSinga = useCallback(async () => {
    if (!reservation || reservation.id.startsWith("tripleseat-")) return;
    const res = await fetch(`/api/reservations/${reservation.id}/singa`);
    const body = (await res.json()) as { sessions: SingaSession[] };
    setSessions(body.sessions ?? []);
  }, [reservation]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadSinga();
      setMessage(null);
      setAdjustMinutesValue("");
      setManagerCode("");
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
  let earlyPlan: ReturnType<typeof staffEarlyStartPlan> | null = null;
  try { earlyPlan = staffEarlyStartPlan(reservation, now); } catch { /* Not an eligible upcoming karaoke booking. */ }
  const confirmingEarlyStart = earlyConfirmation === `${reservation.id}:${reservation.updatedAt}`;

  async function startReservedRoom(early = false, approval?: RoomStartApproval) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/reservations/${reservationId}/singa`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(early
          ? { startEarly: true, expectedUpdatedAt: approval ? earlyWarning?.earlyStart?.expectedUpdatedAt : reservation!.updatedAt, ...approval }
          : { startReservedRoom: true }),
      });
      const body = await res.json();
      if (!res.ok) {
        if (early && body.code === "room_start_buffer_conflict" && body.conflicts?.length) {
          setEarlyWarning({ resourceCode: reservation!.resourceCode, resourceName: reservation!.resourceName, durationMinutes: reservation!.durationMinutes,
            conflicts: body.conflicts, proposedStartsAt: body.startsAt, proposedEndsAt: body.endsAt,
            earlyStart: { reservationId, guestName: reservation!.guestName, originalStartsAt: reservation!.startsAt, originalEndsAt: reservation!.endsAt,
              expectedUpdatedAt: body.expectedUpdatedAt ?? reservation!.updatedAt } });
          return;
        }
        if (early && body.code === "early_start_review_changed") {
          setEarlyWarning(null); setEarlyConfirmation(null); onUpdated();
        }
        setMessage(body.error ?? "Check-in failed");
        return;
      }
      setEarlyConfirmation(null);
      setEarlyWarning(null);
      await loadSinga();
      onUpdated();
      if (body.reservation) onTimesEdited?.(body.reservation);
      setMessage(early
        ? `Started for the full ${body.remainingMinutes} min. Calendar times updated.`
        : `Reserved room started for ${body.remainingMinutes} min`);
    } catch {
      setMessage("Room start could not be confirmed. Refresh and verify the room before trying again.");
    } finally {
      setBusy(false);
    }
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
      setMessage("Staff timer updated");
      return;
    }
    setManagerCode("");
    setMessage(
      body.managerOverride
        ? "Manager override applied - room timer updated"
        : "Room timer updated",
    );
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
    <>
    {earlyWarning?.earlyStart?.reservationId === reservation.id && <RoomStartBufferOverrideDialog request={earlyWarning} busy={busy} error={message}
      onClose={() => { setEarlyWarning(null); setMessage(null); }} onConfirm={approval => void startReservedRoom(true, approval)} />}
    <div className="staff-detail-scrim" aria-hidden="true" />
    <aside
      ref={panelRef}
      className={cn("reservation-panel", reservation && "open")}
      role={mobileSheet ? "dialog" : undefined}
      aria-modal={mobileSheet ? true : undefined}
      aria-label="Reservation details"
    >
      {editingTime?.id === reservation.id && <StaffTimeEditor reservation={editingTime} onClose={() => setEditingTime(null)} onSaved={(updated) => { onUpdated(); onTimesEdited?.(updated); }} />}
      <div className="panel-header">
        <div>
          <p className="panel-kicker">{reservation.resourceName}</p>
          <h2>{reservation.guestName}</h2>
          <p className="panel-code">{reservation.confirmationCode}</p>
        </div>
        <button type="button" className="icon-btn" disabled={busy || Boolean(editingTime)} onClick={onClose} aria-label="Close reservation details">
          <X size={20} />
        </button>
      </div>

      <dl className="detail-grid">
        <dt>Booked on</dt>
        <dd>{staffBookingDateTime(reservation.createdAt)}</dd>
        <dt>Reservation for</dt>
        <dd>
          {format(parseISO(reservation.startsAt), "EEE MMM d, yyyy")} -{" "}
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
        {partyRoomAddonLines(reservation.notes).length > 0 && <>
          <dt>Party extras</dt>
          <dd>{partyRoomAddonLines(reservation.notes).map(line => <div key={line}>{line}</div>)}</dd>
        </>}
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
        {reservation.enteredByEmployeeName && (
          <>
            <dt>Entered by</dt>
            <dd>{reservation.enteredByEmployeeName}</dd>
          </>
        )}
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
                      <strong>
                        Sales tax ({Number(((selectedVipPackage.salesTaxBasisPoints ?? VIP_SALES_TAX_BASIS_POINTS) / 100).toFixed(2))}%)
                      </strong>
                      <small>{formatMoney(selectedVipPackage.salesTaxCents)}</small>
                    </span>
                  )}
                  {selectedVipPackage.gratuityCents !== undefined && (
                    <span>
                      <strong>
                        VIP gratuity ({Number(((selectedVipPackage.gratuityBasisPoints ?? VIP_GRATUITY_BASIS_POINTS) / 100).toFixed(2))}%)
                      </strong>
                      <small>{formatMoney(selectedVipPackage.gratuityCents)}</small>
                    </span>
                  )}
                  <span>
                    <strong>Total</strong>
                    <small>{formatMoney(selectedVipPackage.totalCents)}</small>
                  </span>
                </div>
              ) : isLegacyRexVipBooking(reservation) ? (
                <span className="staff-legacy-rex-vip">
                  <small>Original REX selection</small>
                  <strong>
                    {legacyRexVipSelectionLabel(reservation) ??
                      "Selection not recorded"}
                  </strong>
                </span>
              ) : reservation.vipAddon ? (
                <span className="addon-badge">
                  {vipAddonLabel(reservation.vipAddon)}
                </span>
              ) : reservation.vipBookingKind === "event" ? (
                <span className="addon-badge muted">Event booking</span>
              ) : (
                <span className="addon-badge muted">Configured minimum package</span>
              )}
            </dd>
          </>
        )}
      </dl>

      {!reservation.id.startsWith("tripleseat-") && !reservation.id.startsWith("live-singa-") && (
        <StaffBookingNotes key={reservation.id} reservationId={reservation.id}
          disabled={busy || Boolean(editingTime)} onSaved={onUpdated} onSavingChange={setSavingNotes} />
      )}

      {(reservation.gotabTabUuid || reservation.gotabSyncStatus) && (
        <p className="section-note">
          GoTab: {reservation.gotabTabUuid ?? "-"}
          {reservation.gotabSyncStatus
            ? ` - ${checkoutStateFromSyncStatus(reservation.gotabSyncStatus)?.replace(/_/g, " ")}`
            : ""}
        </p>
      )}

      {reservation.id.startsWith("tripleseat-") ? <section className="singa-section"><h3>EventHost reservation</h3><p className="section-note">This event keeps its scheduled end time. Starting it late gives only the remaining time, with no new payment.</p>{isKaraoke && <EventHostStartButton key={reservation.id} reservation={reservation} disabled={busy} onUpdated={onUpdated} />}</section> : <>
      <section className="singa-section">
        <h3>Calendar block</h3>
        {canStaffDragReservation(reservation, now) && <button type="button" className="btn secondary full staff-edit-time-button"
          disabled={busy} onClick={() => setEditingTime(reservation)}><CalendarClock size={18} /> Edit reservation times</button>}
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
            Guests start their own reserved room at <strong>/checkin</strong> on
            the lobby tablet, up to {SINGA_EARLY_CHECKIN_MINUTES} minutes early.
            The room ends at the scheduled reservation end time, so late
            arrivals receive only the time remaining.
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
              <div className="room-live-actions">
                <button
                  type="button"
                  className="btn primary compact"
                  disabled={busy || tooEarlyForCode || remainingAtCheckIn < 5}
                  onClick={() => void startReservedRoom()}
                >
                  Restart reserved room for remaining time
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
                onClick={() => void startReservedRoom()}
              >
                Start reserved room for remaining time
              </button>
              {earlyPlan && (
                confirmingEarlyStart ? (
                  <div className="checkin-remaining-box">
                    <strong>Start now for {reservation.durationMinutes} minutes?</strong>
                    <p className="section-note">
                      Move this booking to {formatTimeRange(earlyPlan.startsAt, earlyPlan.endsAt)}.
                      The guest keeps their full booked time and the price stays the same.
                      The room must be empty and cleaned. Any scheduling warnings must be reviewed before starting.
                    </p>
                    <div className="panel-actions">
                      <button type="button" className="btn primary" disabled={busy} onClick={() => void startReservedRoom(true)}>
                        <Play size={16} /> {busy ? "Starting..." : "Confirm early start"}
                      </button>
                      <button type="button" className="btn secondary" disabled={busy} onClick={() => setEarlyConfirmation(null)}>Cancel</button>
                    </div>
                  </div>
                ) : (
                  <button type="button" className="btn secondary full" disabled={busy}
                    onClick={() => setEarlyConfirmation(`${reservation.id}:${reservation.updatedAt}`)}>
                    <CalendarClock size={18} /> Start early - full booked time
                  </button>
                )
              )}
            </>
          )}
        </section>
      )}

      </>}
      {message && <p className="panel-message">{message}</p>}
    </aside>
    </>
  );
}
