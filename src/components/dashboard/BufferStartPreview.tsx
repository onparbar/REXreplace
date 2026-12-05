"use client";

import { useState } from "react";
import { RoomStartBufferOverrideDialog } from "./RoomStartBufferOverrideDialog";

export function BufferStartPreview() {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  return <main className="buffer-start-preview">
    <p className="section-note">LOCAL PREVIEW · No room controls or payments are connected</p>
    <h1>Room Deck</h1>
    <p>Prime has just finished. Staff have cleaned it, but 12 minutes remain in its 20-minute reset gap.</p>
    <article><h2>The Prime</h2><p>Ready to start · 60 minutes</p><button className="btn primary" type="button" onClick={() => { setOpen(true); setError(""); setMessage(""); }}>Start Prime for 1 hour</button></article>
    {message && <p role="status">{message}</p>}
    {open && <RoomStartBufferOverrideDialog request={{ resourceCode: "P", resourceName: "The Prime", durationMinutes: 60,
      conflicts: [{id: "local-example", label: "Previous Prime reservation", startsAt: "2026-12-05T22:00:00Z", endsAt: "2026-12-05T23:00:00Z"}] }}
      busy={false} error={error} onClose={() => { setOpen(false); setMessage("Start cancelled. The 20-minute buffer stays in place."); }}
      onConfirm={authorization => {
        if (authorization.managerCode !== "9999") { setError("Incorrect manager override code"); return; }
        setOpen(false); setMessage("Preview complete: the manager-authorized start would be rechecked, recorded against the employee, and started in Singa. No actual room was started.");
      }} />}
  </main>;
}
