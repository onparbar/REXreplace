"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { ChevronDown, Minus, Play, Plus, Power, ShieldCheck, Moon, Sun } from "lucide-react";
import { RoomMinutesDial } from "./RoomMinutesDial";
import styles from "./RoomDeck.module.css";
import { resourceByCode } from "@/lib/constants";
import { formatCountdown } from "@/lib/format";
import type { RoomLiveSession } from "@/lib/singa/session";
import { todayInVenue } from "@/lib/venue-time";
import { cn } from "@/lib/utils";
import { RoomStartBufferOverrideDialog, type BufferStartRequest, type RoomStartApproval } from "./RoomStartBufferOverrideDialog";
import type { RoomStartBufferConflict } from "@/lib/booking/room-start-buffer";
import type { Reservation } from "@/lib/types/reservation";
import { EventHostStartButton } from "./EventHostStartButton";

export type RoomRow = {
  resourceCode: string;
  resourceName: string;
  active: RoomLiveSession | null;
};

type Props = {
  dayIso: string;
  onSelectReservation?: (id: string) => void;
  reservations?: Reservation[];
} & (
  | { room: RoomRow; onUpdated: () => Promise<void>; previewRooms?: never }
  | { previewRooms: RoomRow[]; room?: never; onUpdated?: never }
);

const START_OPTIONS = [
  { label: "1h", minutes: 60 },
  { label: "2h", minutes: 120 },
  { label: "3h", minutes: 180 },
];

export function RoomLiveTimers({
  dayIso,
  onSelectReservation,
  onUpdated,
  reservations = [],
  previewRooms,
  room: selectedRoom,
}: Props) {
  const [darkChassis, setDarkChassis] = useState(false);
  const [showIdleRooms, setShowIdleRooms] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [customMinutesByRoom, setCustomMinutesByRoom] = useState<
    Record<string, string>
  >({});
  const [adjustMinutesByRoom, setAdjustMinutesByRoom] = useState<
    Record<string, string>
  >({});
  const [managerCodeByRoom, setManagerCodeByRoom] = useState<
    Record<string, string>
  >({});
  const [message, setMessage] = useState<string | null>(null);
  const [bufferStart, setBufferStart] = useState<BufferStartRequest | null>(null);
  const isToday = todayInVenue() === dayIso;

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  async function startRoom(
    resourceCode: string,
    resourceName: string,
    durationMinutes: number,
    authorization?: RoomStartApproval,
  ) {
    if (previewRooms) { setMessage(`Preview: ${resourceName} would start for ${durationMinutes} min. No live room was changed.`); return; }
    if (!isToday) {
      setMessage("Switch to today to start a live room");
      return;
    }

    setBusyKey(`${resourceCode}-start-${durationMinutes}`);
    setMessage(null);
    try {
    const res = await fetch("/api/singa/rooms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ resourceCode, durationMinutes, ...authorization }),
    });
    const body = (await res.json()) as {
      error?: string;
      code?: string;
      conflicts?: RoomStartBufferConflict[];
      singaError?: string;
      singaSession?: { durationMinutes?: number };
    };
    if (!res.ok) {
      if (body.code === "room_start_buffer_conflict" && body.conflicts?.length) {
        setBufferStart({ resourceCode, resourceName, durationMinutes, conflicts: body.conflicts });
        return;
      }
      setMessage(body.error ?? "Could not start room");
      return;
    }

    await onUpdated();
    setBufferStart(null);

    if (body.singaError) {
      setMessage(`${resourceName} saved, but timer failed: ${body.singaError}`);
      return;
    }

    const startedMinutes = body.singaSession?.durationMinutes ?? durationMinutes;
    setCustomMinutesByRoom((current) => ({
      ...current,
      [resourceCode]: "",
    }));
    setMessage(`${resourceName} started for ${startedMinutes} min`);
    } catch {
      setMessage("Room start could not be confirmed. Refresh the schedule and verify Singa before trying again.");
    } finally { setBusyKey(null); }
  }

  async function sessionAction(
    room: RoomRow,
    sessionId: string,
    payload: {
      adjustMinutes?: number;
      endSession?: boolean;
      managerCode?: string;
    },
    key: string,
  ) {
    if (previewRooms) { setMessage(`Preview: ${room.resourceName} ${payload.endSession ? "would turn off" : `would adjust by ${payload.adjustMinutes} min`}. No live room was changed.`); return; }
    setBusyKey(key);
    setMessage(null);
    try {
      const reservationId = room.active?.reservationId;
      const res = await fetch(reservationId ? `/api/reservations/${reservationId}/singa` : "/api/singa/rooms", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, ...payload, ...(!reservationId && {
          resourceCode: room.resourceCode, expectedExpiresAt: room.active?.expiresAt,
        }) }),
      });
      const body = await res.json();
      if (!res.ok) {
        setMessage(body.error ?? "Update failed");
        return;
      }
      await onUpdated();
      setManagerCodeByRoom({});
      if (payload.endSession) {
        setMessage("Room turned off");
        return;
      }
      const staffStarted =
        body.staffStarted === true ||
        body.session?.sessionCode?.startsWith("STAFF");
      if (staffStarted) {
        setMessage(
          body.managerOverride
            ? `Manager override applied - added ${payload.adjustMinutes} min`
            : payload.adjustMinutes && payload.adjustMinutes > 0
            ? `Added ${payload.adjustMinutes} min`
            : `Subtracted ${Math.abs(payload.adjustMinutes ?? 0)} min`,
        );
        return;
      }
      setMessage(
        body.managerOverride
          ? "Manager override applied - room timer updated"
          : payload.adjustMinutes && payload.adjustMinutes > 0
            ? `Added ${payload.adjustMinutes} min`
            : "Room timer updated",
      );
    } catch {
      setMessage("Room update could not be confirmed. Refresh the schedule before trying again.");
    } finally {
      setBusyKey(null);
    }
  }

  async function stopExternalRoom(
    resourceCode: string,
    resourceName: string,
    sessionId: string,
  ) {
    if (previewRooms) { setMessage(`Preview: ${resourceName} would turn off. No live room was changed.`); return; }
    setBusyKey(`${resourceCode}-external-end`);
    setMessage(null);
    try {
      const res = await fetch("/api/singa/rooms", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resourceCode, sessionId }),
      });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) {
        setMessage(body.error ?? "Could not turn room off");
        return;
      }
      await onUpdated();
      setMessage(`${resourceName} turned off`);
    } catch {
      setMessage("Could not confirm the room stopped. Verify Singa before trying again.");
    } finally {
      setBusyKey(null);
    }
  }

  const karaokeRooms = previewRooms ?? [selectedRoom];
  const activeCount = karaokeRooms.filter((room) => room.active).length;
  if (!karaokeRooms.length) return null;

  return (
    <section className={cn("room-live-panel", previewRooms && styles.deck, (selectedRoom || showIdleRooms) && "mobile-show-idle-rooms")} data-chassis={darkChassis ? "dark" : "light"} aria-label="Karaoke room controls" aria-busy={busyKey !== null}>
      {previewRooms && <div className="room-live-header">
        <div className={styles.brand}><span className={styles.statusLight} /><div><span className={styles.eyebrow}>ON PAR / ROOM CONTROL</span><h2>Room Deck</h2></div></div>
        <p className={styles.telemetry}><strong>{String(activeCount).padStart(2, "0")}</strong> LIVE <span>/</span> {String(karaokeRooms.length - activeCount).padStart(2, "0")} STANDBY</p>
        <button type="button" className={styles.themeKey} onClick={() => setDarkChassis(v => !v)} aria-label={darkChassis ? "Use light Room Deck chassis" : "Use dark Room Deck chassis"} title={darkChassis ? "Light chassis" : "Dark chassis"}>{darkChassis ? <Sun size={18} /> : <Moon size={18} />}</button>
        <button type="button" className="staff-mobile-room-toggle" aria-expanded={showIdleRooms} aria-controls="staff-room-deck-grid" onClick={() => setShowIdleRooms((current) => !current)}>{showIdleRooms ? "Live rooms only" : "All room controls"}<ChevronDown size={16} /></button>
      </div>}

      <div className="room-live-grid" id="staff-room-deck-grid">
        {karaokeRooms.map((room) => {
          const active = room.active;
          const customValue = customMinutesByRoom[room.resourceCode] ?? "";
          const customMinutes = Math.floor(Number(customValue));
          const maxCustomMinutes =
            (resourceByCode(room.resourceCode)?.maxHours ?? 8) * 60;
          const hasCustomMinutes =
            customValue.trim() !== "" && Number.isFinite(customMinutes);
          const canStartCustom =
            isToday &&
            hasCustomMinutes &&
            customMinutes >= 5 &&
            customMinutes <= maxCustomMinutes &&
            busyKey === null;
          const adjustValue = adjustMinutesByRoom[room.resourceCode] ?? "";
          const managerCode = managerCodeByRoom[room.resourceCode] ?? "";
          const adjustMinutes = Math.floor(Number(adjustValue));
          const hasAdjustMinutes =
            adjustValue.trim() !== "" && Number.isFinite(adjustMinutes);
          const canAdjust = Boolean(
            active &&
            hasAdjustMinutes &&
            adjustMinutes >= 1 &&
            adjustMinutes <= maxCustomMinutes &&
            busyKey === null,
          );
          const liveRemaining = active
            ? Math.max(
                0,
                Math.floor(
                  (new Date(active.expiresAt).getTime() - nowMs) / 1000,
                ),
              )
            : 0;

          return (
            <article
              key={room.resourceCode}
              className={cn("room-live-card", active && "active")}
              style={{ "--room-accent": ({ DI: "#bc333b", GR: "#6c767a", OR: "#087eb0", P: "#41474b", RR: "#8456a5" } as Record<string,string>)[room.resourceCode] ?? "#247e70" } as CSSProperties}
            >
              {previewRooms && <div className="room-live-card-top">
                <div className="room-live-title">
                  <p className="room-live-code">{room.resourceCode}</p>
                  <h3>{room.resourceName}</h3>
                </div>
                {active ? (
                  <span className="room-live-state live"><i />Live</span>
                ) : (
                  <span className="room-live-state"><i />Off</span>
                )}
              </div>}

              {active ? (
                <>
                  <div className="room-live-timer-block">
                    <p className="room-live-countdown" role="timer" aria-label={`${room.resourceName} time remaining`}>
                      {formatCountdown(liveRemaining)}
                    </p>
                    <span>remaining</span>
                  </div>
                  <div className="room-live-session-summary">
                    <button
                      type="button"
                      className="room-live-guest"
                      disabled={!active.reservationId}
                      onClick={() => {
                        if (active.reservationId) {
                          onSelectReservation?.(active.reservationId);
                        }
                      }}
                    >
                      {active.guestName}
                    </button>
                  </div>
                  <RoomMinutesDial value={hasAdjustMinutes ? adjustMinutes : 15} min={1} max={maxCustomMinutes} disabled={busyKey !== null}
                    label={`Select adjustment minutes for ${room.resourceName}`} onChange={value => setAdjustMinutesByRoom(current => ({ ...current, [room.resourceCode]: String(value) }))} />
                    <div className="room-live-actions room-live-active-actions">
                      <label
                        className="room-live-control-label"
                        htmlFor={`room-${room.resourceCode}-adjust-minutes`}
                      >
                        Override room
                      </label>
                      <div className="room-live-adjust-custom">
                        <button
                          type="button"
                          className="btn secondary compact"
                          disabled={!canAdjust}
                          onClick={() =>
                            sessionAction(
                              room,
                              active.sessionId,
                              { adjustMinutes: -adjustMinutes },
                              `${room.resourceCode}-minus-${adjustMinutes}`,
                            )
                          }
                          aria-label={`Subtract custom minutes from ${room.resourceName}`}
                          title="Subtract selected minutes"
                        >
                          <Minus size={14} />
                        </button>
                        <input
                          type="number"
                          min={1}
                          max={maxCustomMinutes}
                          step={5}
                          inputMode="numeric"
                          value={adjustValue}
                          id={`room-${room.resourceCode}-adjust-minutes`}
                          disabled={busyKey !== null}
                          placeholder="Min"
                          aria-label={`Adjust minutes for ${room.resourceName}`}
                          onChange={(event) =>
                            setAdjustMinutesByRoom((current) => ({
                              ...current,
                              [room.resourceCode]: event.target.value,
                            }))
                          }
                        />
                        <button
                          type="button"
                          className="btn secondary compact"
                          disabled={!canAdjust}
                          onClick={() =>
                            sessionAction(
                              room,
                              active.sessionId,
                              { adjustMinutes },
                              `${room.resourceCode}-plus-${adjustMinutes}`,
                            )
                          }
                          aria-label={`Add custom minutes to ${room.resourceName}`}
                          title="Add selected minutes"
                        >
                          <Plus size={14} />
                        </button>
                      </div>
                      <div className="room-live-control-footer">
                        <div className="manager-override-row">
                          <input
                            type="password"
                            inputMode="numeric"
                            maxLength={4}
                            value={managerCode}
                            disabled={busyKey !== null}
                            placeholder="PIN"
                            aria-label={`Manager override PIN for ${room.resourceName}`}
                            onChange={(event) =>
                              setManagerCodeByRoom((current) => ({
                                ...current,
                                [room.resourceCode]: event.target.value,
                              }))
                            }
                          />
                          <button
                            type="button"
                            className="btn secondary compact"
                            disabled={!canAdjust || managerCode.length !== 4}
                            onClick={() =>
                              sessionAction(
                                room,
                                active.sessionId,
                                { adjustMinutes, managerCode },
                                `${room.resourceCode}-override-${adjustMinutes}`,
                              )
                            }
                          >
                            <ShieldCheck size={13} /> Add
                          </button>
                        </div>
                        <button
                          type="button"
                          className="btn danger compact room-live-off-button"
                          aria-label={`Turn off ${room.resourceName}`}
                          title={`Turn off ${room.resourceName}`}
                          disabled={busyKey !== null}
                          onClick={() =>
                            active.reservationId
                              ? sessionAction(room, active.sessionId, { endSession: true }, `${room.resourceCode}-end`)
                              : stopExternalRoom(room.resourceCode, room.resourceName, active.sessionId)
                          }
                        >
                          <Power size={14} /> Off
                        </button>
                      </div>
                    </div>
                </>
              ) : (
                <>
                  <div className="room-live-timer-block"><p className={styles.standbyDisplay}>--:--</p><span>{isToday ? "Standing by" : "Today only"}</span></div>
                  <div className={styles.idleSummary} aria-hidden="true" />
                  <RoomMinutesDial value={hasCustomMinutes ? customMinutes : 60} min={5} max={maxCustomMinutes} disabled={busyKey !== null || !isToday}
                    label={`Select start minutes for ${room.resourceName}`} onChange={value => setCustomMinutesByRoom(current => ({ ...current, [room.resourceCode]: String(value) }))} />
                  <div className="room-live-start-actions">
                    {isToday && !previewRooms && reservations.filter(r => r.id.startsWith("tripleseat-") && r.resourceCode === room.resourceCode && Date.parse(r.startsAt) <= nowMs && Date.parse(r.endsAt) >= nowMs + 5 * 60_000).map(event => <EventHostStartButton key={event.id} reservation={event} disabled={busyKey !== null} onUpdated={() => void onUpdated()} />)}
                    <div className="room-live-start-grid">
                      {START_OPTIONS.map((option) => (
                        <button
                          key={option.minutes}
                          type="button"
                          className="room-start-button"
                          disabled={busyKey !== null || !isToday}
                          onClick={() =>
                            startRoom(
                              room.resourceCode,
                              room.resourceName,
                              option.minutes,
                            )
                          }
                          aria-label={`Start ${room.resourceName} for ${option.label}`}
                        >
                          <Play size={12} aria-hidden />
                          {option.label}
                        </button>
                      ))}
                    </div>
                    <div className="room-live-custom-start">
                      <input
                        type="number"
                        min={5}
                        max={maxCustomMinutes}
                        step={5}
                        inputMode="numeric"
                        value={customValue}
                        disabled={busyKey !== null || !isToday}
                        placeholder="Min"
                        aria-label={`Custom minutes for ${room.resourceName}`}
                        onChange={(event) =>
                          setCustomMinutesByRoom((current) => ({
                            ...current,
                            [room.resourceCode]: event.target.value,
                          }))
                        }
                      />
                      <button
                        type="button"
                        className="room-start-button"
                        disabled={!canStartCustom}
                        onClick={() =>
                          startRoom(
                            room.resourceCode,
                            room.resourceName,
                            customMinutes,
                          )
                        }
                        aria-label={`Start ${room.resourceName} for custom minutes`}
                      >
                        <Play size={12} aria-hidden />
                        Custom
                      </button>
                    </div>
                  </div>
                </>
              )}
            </article>
          );
        })}
      </div>

      {previewRooms && <div className={styles.consoleFooter}><span className={styles.grille} aria-hidden="true" /><span>LOCAL PREVIEW / LIVE CONTROLS DISCONNECTED</span><span className={styles.grille} aria-hidden="true" /></div>}
      {message && <p className="room-live-message" role="status">{message}</p>}
      {bufferStart && <RoomStartBufferOverrideDialog request={bufferStart} busy={busyKey !== null} error={message}
        onClose={() => { setBufferStart(null); setMessage(null); }}
        onConfirm={authorization => startRoom(bufferStart.resourceCode, bufferStart.resourceName, bufferStart.durationMinutes, authorization)} />}
    </section>
  );
}
