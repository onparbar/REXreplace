"use client";

import { useCallback, useEffect, useState } from "react";
import { Minus, Play, Plus, Power } from "lucide-react";
import { formatCountdown } from "@/lib/format";
import type { RoomLiveSession } from "@/lib/singa/session";
import { todayInVenue } from "@/lib/venue-time";
import { cn } from "@/lib/utils";

type RoomRow = {
  resourceCode: string;
  resourceName: string;
  active: RoomLiveSession | null;
};

type Props = {
  dayIso: string;
  onSelectReservation?: (id: string) => void;
  onUpdated?: () => void;
};

const START_OPTIONS = [
  { label: "1h", minutes: 60 },
  { label: "90m", minutes: 90 },
  { label: "2h", minutes: 120 },
  { label: "3h", minutes: 180 },
];

export function RoomLiveTimers({
  dayIso,
  onSelectReservation,
  onUpdated,
}: Props) {
  const [rooms, setRooms] = useState<RoomRow[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const isToday = todayInVenue() === dayIso;

  const loadRooms = useCallback(async () => {
    const res = await fetch(`/api/singa/rooms?day=${dayIso}`);
    const body = (await res.json()) as { rooms?: RoomRow[]; error?: string };
    if (!res.ok) {
      setMessage(body.error ?? "Could not load room timers");
      return;
    }
    setRooms(body.rooms ?? []);
  }, [dayIso]);

  useEffect(() => {
    const initial = window.setTimeout(() => {
      void loadRooms();
    }, 0);
    const refresh = window.setInterval(() => void loadRooms(), 10_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(refresh);
    };
  }, [loadRooms]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  async function startRoom(
    resourceCode: string,
    resourceName: string,
    durationMinutes: number,
  ) {
    if (!isToday) {
      setMessage("Switch to today to start a live room");
      return;
    }

    setBusyKey(`${resourceCode}-start-${durationMinutes}`);
    setMessage(null);
    const res = await fetch("/api/singa/rooms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ resourceCode, durationMinutes }),
    });
    const body = await res.json();
    setBusyKey(null);
    if (!res.ok) {
      setMessage(body.error ?? "Could not start room");
      return;
    }

    await loadRooms();
    onUpdated?.();

    if (body.singaError) {
      setMessage(`${resourceName} saved, but timer failed: ${body.singaError}`);
      return;
    }

    setMessage(`${resourceName} started for ${durationMinutes} min`);
  }

  async function sessionAction(
    reservationId: string,
    sessionId: string,
    payload: { adjustMinutes?: number; endSession?: boolean },
    key: string,
  ) {
    setBusyKey(key);
    setMessage(null);
    const res = await fetch(`/api/reservations/${reservationId}/singa`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, ...payload }),
    });
    const body = await res.json();
    setBusyKey(null);
    if (!res.ok) {
      setMessage(body.error ?? "Update failed");
      return;
    }
    await loadRooms();
    onUpdated?.();
    if (payload.endSession) {
      setMessage("Room turned off");
      return;
    }
    const staffStarted =
      body.staffStarted === true ||
      body.session?.sessionCode?.startsWith("STAFF");
    if (staffStarted) {
      setMessage(
        payload.adjustMinutes && payload.adjustMinutes > 0
          ? `Added ${payload.adjustMinutes} min`
          : `Subtracted ${Math.abs(payload.adjustMinutes ?? 0)} min`,
      );
      return;
    }
    setMessage(
      payload.adjustMinutes && payload.adjustMinutes > 0
        ? `Added ${payload.adjustMinutes} min - new guest code: ${body.session.sessionCode}`
        : `Updated - new guest code: ${body.session.sessionCode}`,
    );
  }

  const karaokeRooms = rooms.filter((room) => room.resourceCode);
  const activeCount = karaokeRooms.filter((room) => room.active).length;
  if (!karaokeRooms.length) return null;

  return (
    <section className="room-live-panel">
      <div className="room-live-header">
        <h2>Room Deck</h2>
        <p>{activeCount} live - {karaokeRooms.length - activeCount} standing by</p>
      </div>

      <div className="room-live-grid">
        {karaokeRooms.map((room) => {
          const active = room.active;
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
            >
              <div className="room-live-card-top">
                <div>
                  <p className="room-live-code">{room.resourceCode}</p>
                  <h3>{room.resourceName}</h3>
                </div>
                {active ? (
                  <p className="room-live-countdown" aria-live="polite">
                    {formatCountdown(liveRemaining)}
                  </p>
                ) : (
                  <p className="room-live-idle">Off</p>
                )}
              </div>

              {active ? (
                <>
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
                  {active.staffStarted ? (
                    <p className="room-live-pin">
                      {active.source === "singa_device"
                        ? "Live in Singa"
                        : "Staff timer running"}
                    </p>
                  ) : (
                    <p className="room-live-pin">
                      Guest code <strong>{active.sessionCode}</strong>
                    </p>
                  )}
                  {active.reservationId ? (
                    <div className="room-live-actions">
                      <button
                        type="button"
                        className="btn secondary compact"
                        disabled={busyKey !== null}
                        onClick={() =>
                          sessionAction(
                            active.reservationId!,
                            active.sessionId,
                            { adjustMinutes: -15 },
                            `${room.resourceCode}-minus`,
                          )
                        }
                        aria-label="Subtract 15 minutes"
                      >
                        <Minus size={14} /> 15m
                      </button>
                      <button
                        type="button"
                        className="btn secondary compact"
                        disabled={busyKey !== null}
                        onClick={() =>
                          sessionAction(
                            active.reservationId!,
                            active.sessionId,
                            { adjustMinutes: 15 },
                            `${room.resourceCode}-plus`,
                          )
                        }
                        aria-label="Add 15 minutes"
                      >
                        <Plus size={14} /> 15m
                      </button>
                      <button
                        type="button"
                        className="btn danger compact"
                        disabled={busyKey !== null}
                        onClick={() =>
                          sessionAction(
                            active.reservationId!,
                            active.sessionId,
                            { endSession: true },
                            `${room.resourceCode}-end`,
                          )
                        }
                      >
                        <Power size={14} /> Off
                      </button>
                    </div>
                  ) : (
                    <p className="section-note">
                      No local reservation block. Manage this one in Singa.
                    </p>
                  )}
                </>
              ) : (
                <>
                  <p className="room-live-empty">
                    {isToday ? "Start room" : "Today only"}
                  </p>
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
                </>
              )}
            </article>
          );
        })}
      </div>

      {message && <p className="room-live-message">{message}</p>}
    </section>
  );
}
