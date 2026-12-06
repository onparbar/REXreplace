"use client";

import { useEffect, useState } from "react";
import { Play } from "lucide-react";
import { formatVenueTime } from "@/lib/venue-time";
import type { Reservation } from "@/lib/types/reservation";
import { RoomStartBufferOverrideDialog, type BufferStartRequest, type RoomStartApproval } from "./RoomStartBufferOverrideDialog";

export function EventHostStartButton({ reservation, disabled, onUpdated }: { reservation: Reservation; disabled?: boolean; onUpdated: () => void }) {
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<BufferStartRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 10_000); return () => window.clearInterval(timer); }, []);
  async function start(approval?: RoomStartApproval) {
    setBusy(true); setError(null);
    try {
      const durationMinutes = Math.ceil((Date.parse(reservation.endsAt) - Date.now()) / 60_000);
      const result = await fetch("/api/singa/rooms", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resourceCode: reservation.resourceCode, durationMinutes, eventHostReservationId: reservation.id, ...approval }) });
      const body = await result.json();
      if (!result.ok) {
        if (body.code === "room_start_buffer_conflict" && body.conflicts?.length) {
          setReview({ resourceCode: reservation.resourceCode, resourceName: reservation.resourceName, durationMinutes,
            eventHostReservationId: reservation.id, eventEndsAt: body.endsAt ?? reservation.endsAt, conflicts: body.conflicts });
        } else setError(body.error ?? "Could not start the event room");
        return;
      }
      setReview(null); onUpdated();
      setError(body.singaError ? `Timer needs verification: ${body.singaError}` : `Room started until ${formatVenueTime(body.singaSession?.expiresAt ?? body.reservation?.endsAt ?? reservation.endsAt)}`);
    } catch { setError("Start could not be confirmed. Verify the room deck and Singa before trying again."); }
    finally { setBusy(false); }
  }
  const available = Date.parse(reservation.startsAt) <= now && Date.parse(reservation.endsAt) >= now + 5 * 60_000;
  return <>
    <button type="button" className="btn secondary full" disabled={busy || disabled || !available} onClick={() => void start()}>
      <Play size={15} /> {busy ? "Checking event…" : `Start event time remaining - until ${formatVenueTime(reservation.endsAt)}`}
    </button>
    {error && !review && <p className="section-note" role="status">{error}</p>}
    {review && <RoomStartBufferOverrideDialog request={review} busy={busy} error={error} onClose={() => { setReview(null); setError(null); }} onConfirm={approval => void start(approval)} />}
  </>;
}
