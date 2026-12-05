"use client";

import { useRef, useState } from "react";
import { useStaffDetailSheet } from "./useStaffDetailSheet";
import { X } from "lucide-react";
import { formatTimeRange } from "@/lib/format";
import type { RoomStartBufferConflict } from "@/lib/booking/room-start-buffer";

export type BufferStartRequest = { resourceCode: string; resourceName: string; durationMinutes: number; conflicts: RoomStartBufferConflict[] };

export function RoomStartBufferOverrideDialog({ request, busy, error, onClose, onConfirm }: {
  request: BufferStartRequest; busy: boolean; error?: string | null; onClose: () => void;
  onConfirm: (authorization: { managerCode: string; overrideReason: string; roomReadyConfirmed: boolean }) => void;
}) {
  const [pin, setPin] = useState("");
  const [reason, setReason] = useState("");
  const [ready, setReady] = useState(false);
  const dialogRef = useRef<HTMLElement>(null);
  useStaffDetailSheet(dialogRef, true, onClose, busy);
  return <div className="staff-modal-backdrop" onClick={() => !busy && onClose()}>
    <section ref={dialogRef} className="staff-modal buffer-start-dialog" role="dialog" aria-modal="true" aria-labelledby="buffer-start-title" onClick={e => e.stopPropagation()}>
      <div className="staff-modal-header"><div><h2 id="buffer-start-title">Start during room reset?</h2><p>{request.resourceName} · {request.durationMinutes} minutes</p></div>
        <button className="icon-btn" type="button" disabled={busy} onClick={onClose} aria-label="Close override"><X size={20} /></button></div>
      <p className="buffer-start-warning">The 20-minute gap is for cleaning. This override shortens that gap; it cannot overlap another reservation or replace a running room.</p>
      <div className="buffer-start-conflicts">{request.conflicts.map(c => <p key={c.id}><strong>{c.label}</strong><span>{formatTimeRange(c.startsAt, c.endsAt)}</span></p>)}</div>
      <label className="field"><span>Reason for override</span><input value={reason} maxLength={300} onChange={e => setReason(e.target.value)} placeholder="Room cleaned and guests ready" /></label>
      <label className="field"><span>Manager PIN</span><input type="password" inputMode="numeric" autoComplete="off" maxLength={4} value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ""))} /></label>
      <label className="buffer-start-ready"><input type="checkbox" checked={ready} onChange={e => setReady(e.target.checked)} /><span>I have checked the room. It is empty, cleaned, and ready for this guest.</span></label>
      <p className="section-note">Recorded against the signed-in employee. Availability is checked again before starting.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="buffer-start-buttons"><button type="button" className="btn" disabled={busy} onClick={onClose}>Keep the buffer</button><button type="button" className="btn primary" disabled={busy || pin.length !== 4 || reason.trim().length < 5 || !ready} onClick={() => onConfirm({managerCode: pin, overrideReason: reason.trim(), roomReadyConfirmed: ready})}>{busy ? "Checking room…" : "Override buffer & start"}</button></div>
    </section>
  </div>;
}
