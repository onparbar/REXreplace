"use client";

import { ROOM_CLEANING_MINUTES } from "@/lib/room-cleaning-shared";
import { useRef, useState } from "react";
import { useStaffDetailSheet } from "./useStaffDetailSheet";
import { X } from "lucide-react";
import { formatTimeRange } from "@/lib/format";
import { roomStartReviewKey, type RoomStartBufferConflict } from "@/lib/booking/room-start-buffer";

export type RoomStartApproval = { confirmConflictStart: true; reviewedConflictsKey: string; roomReadyConfirmed: true };
export type BufferStartRequest = { resourceCode: string; resourceName: string; durationMinutes: number; conflicts: RoomStartBufferConflict[]; eventHostReservationId?: string; eventEndsAt?: string;
  proposedStartsAt?: string; proposedEndsAt?: string;
  earlyStart?: { reservationId: string; guestName: string; originalStartsAt: string; originalEndsAt: string; expectedUpdatedAt: string } };

export function RoomStartBufferOverrideDialog({ request, busy, error, onClose, onConfirm }: {
  request: BufferStartRequest; busy: boolean; error?: string | null; onClose: () => void;
  onConfirm: (authorization: RoomStartApproval) => void;
}) {
  const dialogRef = useRef<HTMLElement>(null);
  useStaffDetailSheet(dialogRef, true, onClose, busy);
  const [start] = useState(() => new Date().toISOString());
  const end = request.proposedEndsAt ?? request.eventEndsAt ?? new Date(Date.parse(start) + request.durationMinutes * 60_000).toISOString();
  const actualOverlap = request.conflicts.some(c => c.kind === "overlap");
  return <div className="staff-modal-backdrop" onClick={() => !busy && onClose()}>
    <section ref={dialogRef} className="staff-modal buffer-start-dialog" role="dialog" aria-modal="true" aria-labelledby="buffer-start-title" onClick={e => e.stopPropagation()}>
      <div className="staff-modal-header"><div><h2 id="buffer-start-title">{request.earlyStart ? "Start this booking early?" : "Are you sure you want to start this room?"}</h2><p>{request.resourceName} · {formatTimeRange(request.proposedStartsAt ?? start, end)}</p></div>
        <button className="icon-btn" type="button" disabled={busy} onClick={onClose} aria-label="Close override"><X size={20} /></button></div>
      {request.earlyStart && <p className="section-note"><strong>{request.earlyStart.guestName} keeps the full {request.durationMinutes} minutes.</strong> This moves the existing booking from {formatTimeRange(request.earlyStart.originalStartsAt, request.earlyStart.originalEndsAt)} to the time shown above. Payment stays unchanged.</p>}
      <p className="buffer-start-warning">{request.earlyStart
        ? "The early start or its temporary booking hold affects the reservations/reset gaps below. Confirm that staff have checked the room and accepted these scheduling implications."
        : request.eventHostReservationId
        ? "You are starting the existing EventHost reservation late. The timer will end at its scheduled end time; arriving late does not add extra time."
        : actualOverlap ? `This timer overlaps an existing reservation. Starting it may delay that guest or event and leave less than ${ROOM_CLEANING_MINUTES} minutes to clean the room.` : `This start leaves less than the normal ${ROOM_CLEANING_MINUTES}-minute cleaning gap.`}</p>
      <div className="buffer-start-conflicts">{request.conflicts.map(c => <p key={c.id}><strong>{c.label}</strong><span>{c.source ?? "Booking"} · {formatTimeRange(c.startsAt, c.endsAt)}</span><span>{c.kind === "overlap" ? `${c.overlapMinutes} minutes inside the reserved time` : `${c.cleaningGapMinutes ?? 0} minutes for cleaning instead of the usual ${ROOM_CLEANING_MINUTES}`}</span></p>)}</div>
      <p className="section-note">{request.earlyStart ? "The old time stays reserved until Singa confirms the new timer, then the same calendar block moves. Other bookings will not be moved or cancelled." : request.eventHostReservationId ? "The EventHost slot stays at its booked times. No new payment is recorded." : "Other reservations will not be moved, cancelled, refunded, or extended automatically."} Only continue if the room is empty, cleaned, and ready. An already-running room cannot be replaced.</p>
      <p className="section-note">Your confirmation is recorded against the signed-in employee. If the schedule changes, you will be asked to review it again.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="buffer-start-buttons"><button type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button><button type="button" className="btn primary" disabled={busy} onClick={() => onConfirm({confirmConflictStart: true, reviewedConflictsKey: roomStartReviewKey(request.conflicts), roomReadyConfirmed: true})}>{busy ? "Checking room…" : request.earlyStart ? "Yes, start booked time early" : request.eventHostReservationId ? "Yes, start remaining event time" : "Yes, start room anyway"}</button></div>
    </section>
  </div>;
}
