"use client";

import { ROOM_CLEANING_MINUTES } from "@/lib/room-cleaning-shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { useStaffDetailSheet } from "./useStaffDetailSheet";
import { RoomStartBufferOverrideDialog, type BufferStartRequest, type RoomStartApproval } from "./RoomStartBufferOverrideDialog";
import type { RoomStartBufferConflict } from "@/lib/booking/room-start-buffer";
import { addMinutes, format, setHours, setMinutes } from "date-fns";
import { X } from "lucide-react";
import { BrandedCalendar } from "@/components/ui/BrandedCalendar";
import {
  RESOURCES,
  resourceByCode,
  resourcePublicName,
  staffBookingDurationRangeForResources,
} from "@/lib/constants";
import { formatMoney } from "@/lib/format";
import { staffBookingTotalCents } from "@/lib/pricing";
import {
  cloneVenuePricingConfig,
  DEFAULT_VENUE_PRICING,
  type VenuePricingConfig,
} from "@/lib/pricing-config";
import type { Reservation } from "@/lib/types/reservation";
import { operatingDayInVenue, reservationDayInVenue } from "@/lib/venue-time";
import { MAX_STAFF_NOTES_LENGTH } from "@/lib/reservations/staff-notes";
import { staffAllDayEvent, staffEventDurationToEnd, staffEventEndTime } from "@/lib/reservations/staff-event-time";
import { staffBookingDateTime } from "@/lib/reservations/staff-booking-dates";
import { STAFF_RESCHEDULE_STEP_MINUTES } from "@/lib/reservations/staff-reschedule";

type Props = {
  open: boolean;
  day: Date;
  defaults?: StaffBookingDefaults | null;
  onClose: (created?: Reservation) => void;
  onCreated: (reservations: Reservation[]) => void;
  previewOnly?: boolean;
};

export type StaffBookingDefaults = {
  resourceCode?: string;
  startsAt?: string;
  durationHours?: number;
};

function roundToBookingStep(date: Date): Date {
  const rounded = new Date(date);
  const mins = rounded.getMinutes();
  const snapped = Math.floor(mins / STAFF_RESCHEDULE_STEP_MINUTES) * STAFF_RESCHEDULE_STEP_MINUTES;
  rounded.setMinutes(snapped, 0, 0);
  return rounded;
}

function defaultStartForDay(day: Date): string {
  const now = new Date();
  const base = new Date(day);
  if (
    format(now, "yyyy-MM-dd") === format(day, "yyyy-MM-dd")
  ) {
    return roundToBookingStep(now).toISOString();
  }
  return setMinutes(setHours(base, 19), 0).toISOString();
}

function clampFullHourDuration(
  value: number,
  minHours: number,
  maxHours: number,
): number {
  return Math.min(maxHours, Math.max(minHours, Math.ceil(value)));
}

export function StaffBookingModal({
  open,
  day,
  defaults,
  onClose,
  onCreated,
  previewOnly = false,
}: Props) {
  const [resourceCodes, setResourceCodes] = useState<string[]>([
    RESOURCES[0]?.code ?? "DI",
  ]);
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [staffNotes, setStaffNotes] = useState("");
  const [partySize, setPartySize] = useState(1);
  const [durationHours, setDurationHours] = useState(1);
  const [startIso, setStartIso] = useState(() => defaultStartForDay(day));
  const [singaAction, setSingaAction] = useState<
    "none" | "staff_timer" | "event_booking"
  >("none");
  const eventBooking = singaAction === "event_booking";
  const [eventTimeMode, setEventTimeMode] = useState<"duration" | "end" | "all_day">("duration");
  const [eventEndTime, setEventEndTime] = useState("00:00");
  const [paymentConfirmed, setPaymentConfirmed] = useState(false);
  const [employeePin, setEmployeePin] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [review, setReview] = useState<{ key: string; conflicts: RoomStartBufferConflict[] } | null>(null);
  const [startReview, setStartReview] = useState<BufferStartRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<{
    reservations: Reservation[];
    staffTimerStarted: boolean;
    eventBooking: boolean;
    singaErrors: string[];
    enteredByEmployeeName: string;
  } | null>(null);
  const [pricing, setPricing] = useState<VenuePricingConfig>(() =>
    cloneVenuePricingConfig(DEFAULT_VENUE_PRICING),
  );

  const selectedResources = useMemo(
    () => RESOURCES.filter((resource) => resourceCodes.includes(resource.code)),
    [resourceCodes],
  );
  const singleResource =
    selectedResources.length === 1 ? selectedResources[0] : null;
  const includesVip = selectedResources.some(
    (resource) => resource.bookingType === "vip",
  );
  const singleKaraoke =
    singleResource?.bookingType === "karaoke" ? singleResource : null;
  const durationRange = useMemo(
    () => staffBookingDurationRangeForResources(selectedResources),
    [selectedResources],
  );
  const capacityRange = selectedResources.length
    ? {
        min: Math.max(...selectedResources.map((resource) => resource.capacityMin)),
        max: Math.min(...selectedResources.map((resource) => resource.capacityMax)),
      }
    : { min: 1, max: 1 };

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void fetch("/api/pricing", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return null;
        return (await response.json()) as { config?: VenuePricingConfig };
      })
      .then((body) => {
        if (!cancelled && body?.config) setPricing(body.config);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      const nextResourceCode =
        defaults?.resourceCode ?? RESOURCES[0]?.code ?? "DI";
      const nextResource = resourceByCode(nextResourceCode);
      const nextDurationRange = nextResource
        ? staffBookingDurationRangeForResources([nextResource])
        : { minHours: 1, maxHours: 1 };
      const nextDuration = clampFullHourDuration(
        defaults?.durationHours ?? nextDurationRange!.minHours,
        nextDurationRange!.minHours,
        nextDurationRange!.maxHours,
      );

      setResourceCodes([nextResourceCode]);
      setGuestName("");
      setGuestPhone("");
      setStaffNotes("");
      setPartySize(nextResource?.capacityMin ?? 1);
      setDurationHours(nextDuration);
      setStartIso(defaults?.startsAt ?? defaultStartForDay(day));
      setSingaAction("none");
      setEventTimeMode("duration");
      setPaymentConfirmed(false);
      setEmployeePin("");
      setSuccess(null);
      setError(null);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [
    open,
    day,
    defaults?.resourceCode,
    defaults?.startsAt,
    defaults?.durationHours,
  ]);

  useEffect(() => {
    if (!durationRange || selectedResources.length === 0) return;
    const timer = window.setTimeout(() => {
      if (!eventBooking) setDurationHours((current) =>
        clampFullHourDuration(
          current,
          durationRange.minHours,
          durationRange.maxHours,
        ),
      );
      setPartySize((current) =>
        Math.min(Math.max(current, capacityRange.min), capacityRange.max),
      );
      if (!singleKaraoke) {
        setSingaAction((current) =>
          current === "staff_timer" ? "none" : current,
        );
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [
    capacityRange.max,
    capacityRange.min,
    durationRange,
    selectedResources.length,
    singleKaraoke,
    eventBooking,
  ]);

  const durationOptions = useMemo(() => {
    if (!durationRange) return [];
    const options: number[] = [];
    for (
      let h = Math.ceil(durationRange.minHours);
      h <= durationRange.maxHours;
      h += 1
    ) {
      options.push(h);
    }
    return options;
  }, [durationRange]);

  const allDay = eventBooking && eventTimeMode === "all_day" ? staffAllDayEvent(reservationDayInVenue(startIso)) : null;
  const startingNow = singleKaraoke && singaAction === "staff_timer";
  const blockStartsAt = startingNow ? new Date().toISOString() : allDay?.startsAt ?? startIso;
  let blockDurationMinutes = allDay?.durationMinutes ?? Math.round(durationHours * 60);
  if (eventBooking && eventTimeMode === "end") {
    try { blockDurationMinutes = staffEventDurationToEnd(startIso, eventEndTime); } catch { blockDurationMinutes = NaN; }
  }
  const estimatedTotal = selectedResources.length && !eventBooking
    ? formatMoney(
        selectedResources.reduce(
          (total, resource) =>
            total +
            staffBookingTotalCents(
              resource,
              operatingDayInVenue(blockStartsAt),
              clampFullHourDuration(durationHours, durationRange?.minHours ?? 1, durationRange?.maxHours ?? 3),
              pricing,
            ),
          0,
        ),
      )
    : null;

  const startLocalValue = format(new Date(blockStartsAt), "yyyy-MM-dd'T'HH:mm");
  const startDayValue = startLocalValue.slice(0, 10);
  const startTimeValue = startLocalValue.slice(11, 16);
  const submitLabel =
    eventBooking
      ? selectedResources.length > 1
        ? `Create ${selectedResources.length} event blocks`
        : "Create event booking"
      : selectedResources.length > 1
      ? `Create ${selectedResources.length} paid blocks`
      : singleKaraoke && singaAction === "staff_timer"
      ? "Create block + start room"
      : "Add paid booking";

  const modalRef = useRef<HTMLDivElement | null>(null);
  useStaffDetailSheet(modalRef, open && !startReview, () => {
    if (review) { setReview(null); return; }
    if (!submitting) closeModal();
  }, submitting);

  if (!open) return null;

  function setResourceSelection(codes: string[]) {
    const selected = RESOURCES.filter((resource) => codes.includes(resource.code)).map(
      (resource) => resource.code,
    );
    setResourceCodes(selected);
    setError(null);
  }

  function toggleResource(code: string) {
    setResourceSelection(
      resourceCodes.includes(code)
        ? resourceCodes.filter((selectedCode) => selectedCode !== code)
        : [...resourceCodes, code],
    );
  }

  async function submit(startApproval?: RoomStartApproval) {
    if (submitting) return;
    if (previewOnly) { setError("Preview only. No booking was saved."); return; }
    if (eventBooking && (!Number.isInteger(blockDurationMinutes) || blockDurationMinutes < 5 || blockDurationMinutes > 1440)) {
      setError("Enter an event length between 5 minutes and 24 hours");
      return;
    }
    if (selectedResources.length === 0) {
      setError("Select at least one room or VIP section");
      return;
    }
    if (!guestName.trim()) {
      setError("Guest name is required");
      return;
    }
    if (!paymentConfirmed) {
      setError(
        eventBooking
          ? "Confirm that the event is approved before saving the block"
          : "Confirm that payment was received before saving the block",
      );
      return;
    }
    if (!/^\d{4}$/.test(employeePin)) {
      setError("Enter your 4-digit employee PIN");
      return;
    }

    setSubmitting(true);
    setError(null);

    let res: Response;
    let body: Record<string, unknown>;
    try {
      res = await fetch("/api/reservations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          staffWalkIn: true,
          reviewedBlockKey: review?.key,
          ...startApproval,
          resourceCode: selectedResources[0].code,
          resourceCodes: selectedResources.map((resource) => resource.code),
          guestName: guestName.trim(),
          guestPhone: guestPhone.trim() || undefined,
          staffNotes: staffNotes.trim() || undefined,
          partySize,
          startsAt: blockStartsAt,
          durationMinutes: blockDurationMinutes,
          markPaid: true,
          payAtVenue: false,
          singaMode:
            singleKaraoke && singaAction === "staff_timer"
              ? "staff_timer"
              : "none",
          staffBookingKind: eventBooking ? "event" : "paid_block",
          vipBookingKind: includesVip
            ? eventBooking
              ? "event"
              : "walk_in"
            : undefined,
          employeePin,
        }),
      });
      body = (await res.json()) as Record<string, unknown>;
    } catch {
      setSubmitting(false);
      setError("Could not reach the booking service. Try again.");
      return;
    }
    setSubmitting(false);

    if (!res.ok) {
      if (res.status === 409 && Array.isArray(body.conflicts) && body.conflicts.length) {
        if (body.code === "staff_block_conflict" && typeof body.reviewKey === "string" && !startingNow) {
          if (review) setError("The schedule changed. Review the updated conflicts below.");
          setReview({ key: body.reviewKey, conflicts: body.conflicts });
          return;
        }
        if (body.code === "room_start_buffer_conflict" && startingNow) {
          const room = selectedResources[0];
          setStartReview({ resourceCode: room.code, resourceName: room.name, durationMinutes: blockDurationMinutes,
            proposedStartsAt: String(body.startsAt), proposedEndsAt: String(body.endsAt), conflicts: body.conflicts });
          return;
        }
      }
      setReview(null);
      setStartReview(null);
      setError(
        typeof body.error === "string"
          ? body.error
          : "Could not create booking",
      );
      return;
    }

    setReview(null);
    setStartReview(null);
    const reservations: Reservation[] = Array.isArray(body.reservations)
      ? (body.reservations as Reservation[])
      : body.reservation
        ? [body.reservation as Reservation]
        : [];
    const results: Array<{
      singaSession?: { sessionCode?: string | null };
      singaError?: string | null;
    }> = Array.isArray(body.results)
      ? body.results
      : [body];
    if (reservations.length === 0) {
      setError("The blocks were saved, but the calendar response was incomplete. Refresh the schedule.");
      return;
    }

    setSuccess({
      reservations,
      eventBooking,
      staffTimerStarted: results.some(
        (result) =>
          result.singaSession?.sessionCode === "STAFF" ||
          Boolean(result.singaSession?.sessionCode?.startsWith("STAFF:")),
      ),
      singaErrors: results
        .map((result) => result.singaError)
        .filter((message: string | null | undefined): message is string =>
          Boolean(message),
        ),
      enteredByEmployeeName:
        typeof body.enteredByEmployeeName === "string"
          ? body.enteredByEmployeeName
          : reservations[0].enteredByEmployeeName ?? "Staff member",
    });
    setEmployeePin("");
    onCreated(reservations);
  }

  function closeModal() {
    if (submitting) return;
    if (review) { setReview(null); setError(null); return; }
    setGuestName("");
    setGuestPhone("");
    setStaffNotes("");
    setSingaAction("none");
    setPaymentConfirmed(false);
    setEmployeePin("");
    setSuccess(null);
    setError(null);
    onClose(success?.reservations.at(-1));
  }

  if (startReview) return <RoomStartBufferOverrideDialog request={startReview} busy={submitting} error={error}
    onClose={() => { setStartReview(null); setError(null); }} onConfirm={approval => void submit(approval)} />;

  if (review) return (
    <div className="staff-modal-backdrop" onClick={closeModal}>
      <div className="staff-modal buffer-start-dialog" role="alertdialog" aria-modal="true" ref={modalRef}
        aria-labelledby="block-review-title" onClick={event => event.stopPropagation()}>
        <div className="staff-modal-header">
          <h2 id="block-review-title">Override scheduling conflicts?</h2>
          <button type="button" className="icon-btn" onClick={closeModal} disabled={submitting} aria-label="Back to block"><X size={20} /></button>
        </div>
        <p><strong>{guestName}</strong> · {selectedResources.map(r => r.name).join(", ")}</p>
        <p>{staffBookingDateTime(blockStartsAt)} to {staffBookingDateTime(addMinutes(new Date(blockStartsAt), blockDurationMinutes).toISOString())}</p>
        <p className="buffer-start-warning">Saving will double-book a space or shorten the {ROOM_CLEANING_MINUTES}-minute cleaning window. Existing reservations stay in place. No timer will start.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="buffer-start-conflicts">
          {review.conflicts.map(c => <p key={c.id}>
            <strong>{c.label}</strong>
            <span>{c.source} · {staffBookingDateTime(c.startsAt)} to {staffBookingDateTime(c.endsAt)}</span>
            <span>{c.kind === "overlap" ? `${c.overlapMinutes} min overlap` : `${c.cleaningGapMinutes} min for cleaning`}</span>
          </p>)}
        </div>
        <p className="section-note">Your employee PIN identifies who approved this override.</p>
        <div className="buffer-start-buttons">
          <button type="button" className="btn secondary" disabled={submitting} onClick={closeModal}>Back to edit</button>
          <button type="button" className="btn primary" disabled={submitting} onClick={() => void submit()}>
            {submitting ? "Checking schedule..." : "Override and save"}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="staff-modal-backdrop" onClick={closeModal}>
      <div
        ref={modalRef}
        className="staff-modal staff-booking-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="staff-booking-title"
      >
        <div className="staff-modal-header">
          <div>
            <h2 id="staff-booking-title">Create calendar block</h2>
            <p>Save a paid booking, start a room, or add an event booking.</p>
          </div>
          <button type="button" className="icon-btn" onClick={closeModal} aria-label="Close">
            <X size={20} />
          </button>
        </div>

        {success ? (
          <div className="staff-modal-success">
            <p>
              <strong>{success.reservations[0].guestName}</strong>{" "}
              {success.reservations.length === 1
                ? `booked in ${success.reservations[0].resourceName}`
                : `booked across ${success.reservations.length} spaces`}
            </p>
            {success.reservations.length > 1 && (
              <p className="staff-modal-room-summary">
                {success.reservations
                  .map((reservation) => reservation.resourceName)
                  .join(", ")}
              </p>
            )}
            <p className="section-note">
              {format(new Date(success.reservations[0].startsAt), "MMM d, h:mm a")}
              {" - "}
              {format(new Date(success.reservations[0].endsAt), "h:mm a")}
            </p>
            <p className="section-note">
              Entered by <strong>{success.enteredByEmployeeName}</strong>
            </p>
            {success.staffTimerStarted ? (
              <div className="staff-modal-code-box">
                <p>Staff timer started</p>
                <p className="section-note">
                  The room is running directly in Singa.
                </p>
              </div>
            ) : success.eventBooking ? (
              <p className="section-note">
                Event booking{success.reservations.length === 1 ? "" : "s"}{" "}
                added to the calendar.
              </p>
            ) : success.reservations.every(
                (reservation) => reservation.bookingType === "vip",
              ) ? (
              <p className="section-note">
                VIP booking{success.reservations.length === 1 ? "" : "s"} added
                to the calendar.
              </p>
            ) : (
              <p className="section-note">
                Paid block{success.reservations.length === 1 ? "" : "s"} saved.
                Start karaoke rooms individually when guests are ready.
              </p>
            )}
            {success.singaErrors.map((message) => (
              <p className="form-error" key={message}>{message}</p>
            ))}
            <button type="button" className="btn primary full" onClick={closeModal}>
              Done
            </button>
          </div>
        ) : (
          <>
            <fieldset className="staff-room-picker">
              <legend>
                Spaces
                <span>{selectedResources.length} selected</span>
              </legend>
              <div className="staff-room-picker-actions" aria-label="Room selection shortcuts">
                <button
                  type="button"
                  onClick={() =>
                    setResourceSelection(
                      RESOURCES.filter(
                        (resource) => resource.bookingType === "karaoke",
                      ).map((resource) => resource.code),
                    )
                  }
                >
                  All karaoke
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setResourceSelection(
                      RESOURCES.filter(
                        (resource) => resource.bookingType === "vip",
                      ).map((resource) => resource.code),
                    )
                  }
                >
                  Both VIPs
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setResourceSelection(RESOURCES.map((resource) => resource.code))
                  }
                >
                  All spaces
                </button>
                <button type="button" onClick={() => setResourceSelection([])}>
                  Clear
                </button>
              </div>
              <div className="staff-room-picker-groups">
                {(["karaoke", "vip"] as const).map((bookingType) => (
                  <div className="staff-room-picker-group" key={bookingType}>
                    <p>{bookingType === "karaoke" ? "Karaoke rooms" : "VIP sections"}</p>
                    <div className="staff-room-picker-options">
                      {RESOURCES.filter(
                        (resource) => resource.bookingType === bookingType,
                      ).map((resource) => (
                        <label key={resource.code}>
                          <input
                            type="checkbox"
                            checked={resourceCodes.includes(resource.code)}
                            onChange={() => toggleResource(resource.code)}
                          />
                          <span>{resourcePublicName(resource)}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </fieldset>

            {includesVip && (
              <p className="staff-vip-minimum-note">
                VIP sections use a {formatMoney(pricing.vip.minimumSpendCents)} minimum spend.
              </p>
            )}

            <label className="field">
              <span>Guest name</span>
              <input
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                autoFocus
                placeholder="Walk-in guest"
              />
            </label>

            <label className="field">
              <span>Phone (optional)</span>
              <input
                type="tel"
                value={guestPhone}
                onChange={(e) => setGuestPhone(e.target.value)}
                placeholder="For GoTab / contact"
              />
            </label>

            <label className="field staff-booking-notes">
              <span>Staff notes (optional)</span>
              <textarea rows={3} maxLength={MAX_STAFF_NOTES_LENGTH} value={staffNotes}
                onChange={(event) => setStaffNotes(event.target.value)}
                placeholder="Add a note for staff" />
            </label>

            <div className="staff-modal-grid">
              <label className="field">
                <span>
                  {selectedResources.length > 1 ? "Guests per space" : "Party size"}
                </span>
                <input
                  type="number"
                  min={capacityRange.min}
                  max={capacityRange.max}
                  value={partySize}
                  onChange={(e) => setPartySize(Number(e.target.value) || 1)}
                />
              </label>
              {!eventBooking && <label className="field">
                <span>Duration</span>
                <select
                  value={durationHours}
                  onChange={(e) => setDurationHours(Number(e.target.value))}
                >
                  {durationOptions.map((h) => (
                    <option key={h} value={h}>
                      {h} hr
                    </option>
                  ))}
                </select>
              </label>}
            </div>

            {eventBooking && <div className="staff-modal-grid">
              <label className="field"><span>Event timing</span><select value={eventTimeMode} onChange={e => {
                setEventTimeMode(e.target.value as "duration" | "end" | "all_day");
                if (e.target.value === "all_day") setStartIso(staffAllDayEvent(reservationDayInVenue(startIso)).startsAt);
                if (e.target.value === "end") setEventEndTime(staffEventEndTime(startIso, Math.max(5, Math.round(durationHours * 60))));
              }}><option value="duration">Custom duration</option><option value="end">Start and end time</option><option value="all_day">All-day</option></select></label>
              {eventTimeMode === "duration" ? <label className="field"><span>Event length (hours)</span><input type="number" min={0.25} max={24} step={0.25} value={durationHours || ""} onChange={e => setDurationHours(Number(e.target.value))} /></label>
                : eventTimeMode === "end" ? <label className="field"><span>End time</span><input type="time" step={60} value={eventEndTime} onChange={e => setEventEndTime(e.target.value)} /></label> : null}
              <p className="section-note">{allDay && "All-day · Starts at 11:00 AM · "}{Number.isFinite(blockDurationMinutes) && blockDurationMinutes > 0 && blockDurationMinutes <= 1440 ? `${Math.floor(blockDurationMinutes / 60)} hr ${blockDurationMinutes % 60 ? `${blockDurationMinutes % 60} min` : ""} · Ends ${staffBookingDateTime(new Date(Date.parse(blockStartsAt) + blockDurationMinutes * 60_000).toISOString())}` : "Enter a valid event length."}</p>
            </div>}

            <fieldset className="staff-modal-payment">
              <legend>Block type</legend>
              <label>
                <input
                  type="radio"
                  name="singaAction"
                  checked={singaAction === "none"}
                  onChange={() => {
                    setSingaAction("none");
                    setPaymentConfirmed(false);
                  }}
                />
                Save paid block
              </label>
              {singleKaraoke && (
                <label>
                  <input
                    type="radio"
                    name="singaAction"
                    checked={singaAction === "staff_timer"}
                    onChange={() => {
                      setSingaAction("staff_timer");
                      setPaymentConfirmed(false);
                    }}
                  />
                  Start room
                </label>
              )}
              <label>
                <input
                  type="radio"
                  name="singaAction"
                  checked={singaAction === "event_booking"}
                  onChange={() => {
                    setSingaAction("event_booking");
                    setPaymentConfirmed(false);
                  }}
                />
                Event booking
              </label>
            </fieldset>

            {startingNow ? <p className="section-note">Starts immediately. To schedule a future reservation, choose Save paid block.</p> : <div className="staff-start-fields">
              <BrandedCalendar
                date={startDayValue}
                label="Start date"
                onChange={(nextDay) => {
                  const [year, month, dateOfMonth] = nextDay.split("-").map(Number);
                  const next = new Date(startIso);
                  next.setFullYear(year, month - 1, dateOfMonth);
                  setStartIso(next.toISOString());
                }}
                className="staff-start-calendar"
              />
              <label className="field">
                <span>Start time</span>
                <input
                  type="time"
                  disabled={Boolean(allDay)}
                  step={STAFF_RESCHEDULE_STEP_MINUTES * 60}
                  value={startTimeValue}
                  onChange={(event) => {
                    const [hours, minutes] = event.target.value.split(":").map(Number);
                    const next = new Date(startIso);
                    next.setHours(hours, minutes, 0, 0);
                    setStartIso(next.toISOString());
                  }}
                />
              </label>
            </div>}

            {estimatedTotal && (
              <p className="staff-modal-total">Estimated total - {estimatedTotal}</p>
            )}

            <label className="staff-payment-confirmation">
              <input
                type="checkbox"
                checked={paymentConfirmed}
                onChange={(event) => setPaymentConfirmed(event.target.checked)}
              />
              <span>
                {eventBooking
                  ? "This event is confirmed outside this dashboard. It will be saved as an event booking, not a new GoTab online sale."
                  : "Payment was received outside this dashboard. This will be saved as a paid staff entry, not a new GoTab online sale."}
              </span>
            </label>

            <label className="field">
              <span>Employee PIN</span>
              <input
                type="password"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={4}
                autoComplete="off"
                name="staff-employee-pin"
                value={employeePin}
                onChange={(event) => {
                  setEmployeePin(event.target.value.replace(/\D/g, "").slice(0, 4));
                  setError(null);
                }}
                placeholder="4-digit PIN"
                aria-label="Employee PIN"
              />
            </label>

            {error && <p className="form-error">{error}</p>}

            <button
              type="button"
              className="btn primary full"
              disabled={
                submitting ||
                selectedResources.length === 0 ||
                !paymentConfirmed ||
                employeePin.length !== 4
              }
              onClick={() => void submit()}
            >
              {submitting ? "Saving..." : submitLabel}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
