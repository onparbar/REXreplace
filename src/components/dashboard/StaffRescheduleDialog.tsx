"use client";

import { useEffect } from "react";
import { addMinutes, format, parseISO } from "date-fns";
import { ArrowRight, X } from "lucide-react";
import { resourceByCode } from "@/lib/constants";
import type { Reservation } from "@/lib/types/reservation";
import { formatVenueTime } from "@/lib/venue-time";
import { isLiveKaraokeTransfer } from "@/lib/reservations/staff-reschedule";

type Props = {
  reservation: Reservation;
  targetResourceCode: string;
  targetStartsAt: string;
  targetEndsAt?: string;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
};

function dateAndTime(startsAt: string, endsAt: string): string {
  return `${format(parseISO(startsAt), "EEE, MMM d")} at ${formatVenueTime(
    startsAt,
  )}-${formatVenueTime(endsAt)}`;
}

export function StaffRescheduleDialog({
  reservation,
  targetResourceCode,
  targetStartsAt,
  targetEndsAt: editedEndsAt,
  busy,
  error,
  onCancel,
  onConfirm,
}: Props) {
  const liveTransfer = isLiveKaraokeTransfer(reservation);
  const targetResource = resourceByCode(targetResourceCode);
  const targetEndsAt = editedEndsAt ?? addMinutes(
    parseISO(targetStartsAt),
    reservation.durationMinutes,
  ).toISOString();

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) onCancel();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [busy, onCancel]);

  return (
    <div
      className="staff-modal-backdrop staff-reschedule-backdrop"
      onClick={() => {
        if (!busy) onCancel();
      }}
    >
      <div
        className="staff-reschedule-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="staff-reschedule-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="staff-modal-header">
          <div>
            <p className="panel-kicker">Schedule edit</p>
            <h2 id="staff-reschedule-title">{liveTransfer ? "Confirm room transfer" : "Confirm new time"}</h2>
            <p>
              Move <strong>{reservation.guestName}</strong> before updating the
              staff calendar.
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onCancel}
            disabled={busy}
            aria-label="Cancel schedule change"
          >
            <X size={20} />
          </button>
        </div>

        <div className="staff-reschedule-comparison">
          <div>
            <span>Current</span>
            <strong>{reservation.resourceName}</strong>
            <p>{dateAndTime(reservation.startsAt, reservation.endsAt)}</p>
          </div>
          <ArrowRight size={22} aria-hidden />
          <div className="proposed">
            <span>New</span>
            <strong>{targetResource?.name ?? targetResourceCode}</strong>
            <p>{dateAndTime(targetStartsAt, targetEndsAt)}</p>
          </div>
        </div>

        <p className="staff-reschedule-note">
          {liveTransfer ? "The old room will stop and the new room will start with only the time remaining, ending at the original reservation end time. Payment stays unchanged. The old room will need cleaning." : editedEndsAt ? "This changes the reservation window only. Collected payment, guest details and VIP package selections stay the same." : "Booking length, payment, guest details, and VIP package selections will stay the same."} The 20-minute room reset and current EventHost schedule are checked again when
          you confirm.
        </p>

        {error && <p className="form-error">{error}</p>}

        <div className="staff-reschedule-actions">
          <button
            type="button"
            className="btn secondary"
            onClick={onCancel}
            disabled={busy}
          >
            {liveTransfer ? "Keep current room" : "Keep current time"}
          </button>
          <button
            type="button"
            className="btn primary"
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? (liveTransfer ? "Transferring room..." : "Checking availability...") : liveTransfer ? "Transfer room" : "Confirm change"}
          </button>
        </div>
      </div>
    </div>
  );
}
