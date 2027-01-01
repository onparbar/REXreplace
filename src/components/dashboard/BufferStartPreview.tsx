"use client";

import { ROOM_CLEANING_MINUTES } from "@/lib/room-cleaning-shared";
import { useState } from "react";
import { RoomStartBufferOverrideDialog } from "./RoomStartBufferOverrideDialog";

export function BufferStartPreview() {
  const [open, setOpen] = useState<"deck" | "early" | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [now] = useState(() => Date.now());
  return <main className="buffer-start-preview">
    <p className="section-note">LOCAL PREVIEW · No room controls or payments are connected</p>
    <h1>Room Deck</h1>
    <p>Preview a reservation overlap warning. No room will actually start.</p>
    <article><h2>The Prime</h2><p>Ready to start · 60 minutes</p><button className="btn primary" type="button" onClick={() => { setOpen("deck"); setError(""); setMessage(""); }}>Start Prime for 1 hour</button>
      <button className="btn" type="button" onClick={() => { setOpen("early"); setError(""); setMessage(""); }}>Preview existing booking early start</button></article>
    {message && <p role="status">{message}</p>}
    {open && <RoomStartBufferOverrideDialog request={{ resourceCode: "P", resourceName: "The Prime", durationMinutes: 60,
      ...(open === "early" ? { proposedStartsAt: new Date(now).toISOString(), proposedEndsAt: new Date(now + 60 * 60_000).toISOString(),
        earlyStart: { reservationId: "preview-only", guestName: "Example guest", originalStartsAt: new Date(now + 12 * 60_000).toISOString(), originalEndsAt: new Date(now + 72 * 60_000).toISOString(), expectedUpdatedAt: new Date(now).toISOString() } } : {}),
      conflicts: open === "early"
        ? [{ id: "previous-example", label: "The Prime - Previous guest", startsAt: new Date(now - 68 * 60_000).toISOString(), endsAt: new Date(now - 8 * 60_000).toISOString(), source: "Booking", kind: "buffer", cleaningGapMinutes: 8 }]
        : [{id: "local-example", label: "The Prime - Example holiday event", startsAt: new Date(now).toISOString(), endsAt: new Date(now + 30 * 60_000).toISOString(), source: "EventHost", kind: "overlap", overlapMinutes: 30}] }}
      busy={false} error={error} onClose={() => { setOpen(null); setMessage(`Start cancelled. The ${ROOM_CLEANING_MINUTES}-minute buffer stays in place.`); }}
      onConfirm={() => {
        setOpen(null); setMessage("Preview complete: staff accepted the displayed warning. The start would be rechecked and recorded against the signed-in employee. No actual room was started.");
      }} />}
  </main>;
}
