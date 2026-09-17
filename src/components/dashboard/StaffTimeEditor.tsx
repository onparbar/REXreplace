"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { RESOURCES } from "@/lib/constants";
import { BrandedCalendar } from "@/components/ui/BrandedCalendar";
import { StaffRescheduleDialog } from "./StaffRescheduleDialog";
import {
  buildStaffReschedulePlan,
  type StaffReschedulePlan,
} from "@/lib/reservations/staff-reschedule";
import type { Reservation } from "@/lib/types/reservation";
import {
  operatingDayInVenue,
  operatingDayNowInVenue,
  venueDateTimeToUtc,
  VENUE_TIMEZONE,
} from "@/lib/venue-time";

function venueClock(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: VENUE_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
}

export function StaffTimeEditor({
  reservation,
  onClose,
  onSaved,
}: {
  reservation: Reservation;
  onClose: () => void;
  onSaved: (reservation: Reservation) => void;
}) {
  const [date, setDate] = useState(() =>
    operatingDayInVenue(reservation.startsAt),
  );
  const [startTime, setStartTime] = useState(() =>
    venueClock(reservation.startsAt),
  );
  const [endTime, setEndTime] = useState(() => venueClock(reservation.endsAt));
  const [resourceCode, setResourceCode] = useState(reservation.resourceCode);
  const [plan, setPlan] = useState<StaffReschedulePlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [busy, onClose]);

  function review() {
    setError(null);
    try {
      const clockMinutes = (value: string) => {
        if (!/^\d{2}:\d{2}$/.test(value))
          throw new Error("Choose valid start and end times");
        const [hour, minute] = value.split(":").map(Number);
        if (hour > 23 || minute > 59)
          throw new Error("Choose valid start and end times");
        return hour * 60 + minute;
      };
      const startMinutes = clockMinutes(startTime);
      let endMinutes = clockMinutes(endTime);
      const startOffset = startMinutes < 120 ? 1440 : 0;
      if (endMinutes <= startMinutes || startOffset) endMinutes += 1440;
      setPlan(
        buildStaffReschedulePlan(reservation, {
          resourceCode,
          startsAt: venueDateTimeToUtc(
            date,
            Math.floor((startMinutes + startOffset) / 60),
            startMinutes % 60,
          ).toISOString(),
          endsAt: venueDateTimeToUtc(
            date,
            Math.floor(endMinutes / 60),
            endMinutes % 60,
          ).toISOString(),
        }),
      );
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Choose valid reservation times",
      );
    }
  }

  async function save() {
    if (!plan || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/reservations/${reservation.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resourceCode: plan.resourceCode,
          startsAt: plan.startsAt,
          endsAt: plan.endsAt,
          expectedUpdatedAt: reservation.updatedAt,
        }),
      });
      const body = (await response.json()) as {
        error?: string;
        reservation?: Reservation;
      };
      if (!response.ok || !body.reservation)
        throw new Error(body.error ?? "Could not edit this booking");
      onSaved(body.reservation);
      onClose();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not edit this booking",
      );
    } finally {
      setBusy(false);
    }
  }

  if (plan)
    return (
      <StaffRescheduleDialog
        reservation={reservation}
        targetResourceCode={plan.resourceCode}
        targetStartsAt={plan.startsAt}
        targetEndsAt={plan.endsAt}
        busy={busy}
        error={error}
        onCancel={() => {
          if (!busy) {
            setPlan(null);
            setError(null);
          }
        }}
        onConfirm={() => void save()}
      />
    );

  return (
    <div
      className="staff-modal-backdrop staff-reschedule-backdrop"
      onClick={onClose}
    >
      <form
        className="staff-reschedule-dialog staff-time-editor"
        role="dialog"
        aria-modal="true"
        aria-labelledby="staff-time-editor-title"
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          review();
        }}
      >
        <div className="staff-modal-header">
          <div>
            <p className="panel-kicker">{reservation.resourceName}</p>
            <h2 id="staff-time-editor-title">Edit reservation times</h2>
            <p>{reservation.guestName}</p>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close time editor"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </div>
        <div className="staff-time-editor-fields">
          <BrandedCalendar
            date={date}
            onChange={setDate}
            label="Reservation date"
            minDate={operatingDayNowInVenue()}
          />
          {reservation.bookingType === "vip" && (
            <label className="staff-time-editor-resource">
              VIP section
              <select
                value={resourceCode}
                onChange={(event) => setResourceCode(event.target.value)}
              >
                {RESOURCES.filter(
                  (resource) => resource.bookingType === "vip",
                ).map((resource) => (
                  <option key={resource.code} value={resource.code}>
                    {resource.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Start time
            <input
              type="time"
              step="60"
              required
              value={startTime}
              onChange={(event) => setStartTime(event.target.value)}
            />
          </label>
          <label>
            End time
            <input
              type="time"
              step="60"
              required
              value={endTime}
              onChange={(event) => setEndTime(event.target.value)}
            />
          </label>
        </div>
        <p className="staff-reschedule-note">
          Staff schedule adjustment only. Payment and package selections stay
          unchanged. Times are in On Par&apos;s local time.
        </p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="staff-reschedule-actions">
          <button type="button" className="btn secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary">
            Review change
          </button>
        </div>
      </form>
    </div>
  );
}
