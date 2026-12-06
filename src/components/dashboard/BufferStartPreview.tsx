"use client";

import { useState } from "react";
import { RoomStartBufferOverrideDialog } from "./RoomStartBufferOverrideDialog";

export function BufferStartPreview() {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [now] = useState(() => Date.now());
  return <main className="buffer-start-preview">
    <p className="section-note">LOCAL PREVIEW · No room controls or payments are connected</p>
    <h1>Room Deck</h1>
    <p>Preview a reservation overlap warning. No room will actually start.</p>
    <article><h2>The Prime</h2><p>Ready to start · 60 minutes</p><button className="btn primary" type="button" onClick={() => { setOpen(true); setError(""); setMessage(""); }}>Start Prime for 1 hour</button></article>
    {message && <p role="status">{message}</p>}
    {open && <RoomStartBufferOverrideDialog request={{ resourceCode: "P", resourceName: "The Prime", durationMinutes: 60,
      conflicts: [{id: "local-example", label: "The Prime - Example holiday event", startsAt: new Date(now).toISOString(), endsAt: new Date(now + 30 * 60_000).toISOString(), source: "EventHost", kind: "overlap", overlapMinutes: 30}] }}
      busy={false} error={error} onClose={() => { setOpen(false); setMessage("Start cancelled. The 20-minute buffer stays in place."); }}
      onConfirm={() => {
        setOpen(false); setMessage("Preview complete: staff accepted the displayed warning. The start would be rechecked and recorded against the signed-in employee. No actual room was started.");
      }} />}
  </main>;
}
