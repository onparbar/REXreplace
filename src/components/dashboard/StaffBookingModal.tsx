"use client";

import { useEffect, useMemo, useState } from "react";
import { format, setHours, setMinutes } from "date-fns";
import { X } from "lucide-react";
import { BrandedCalendar } from "@/components/ui/BrandedCalendar";
import {
  RESOURCES,
  resourceByCode,
  resourcePublicName,
} from "@/lib/constants";
import { formatMoney } from "@/lib/format";
import type { Reservation, VipAddonCode } from "@/lib/types/reservation";
import { VIP_ADDONS } from "@/lib/vip-addons";

type Props = {
  open: boolean;
  day: Date;
  defaults?: StaffBookingDefaults | null;
  onClose: () => void;
  onCreated: (reservation: Reservation) => void;
};

export type StaffBookingDefaults = {
  resourceCode?: string;
  startsAt?: string;
  durationHours?: number;
};

function roundToTenMinutes(date: Date): Date {
  const rounded = new Date(date);
  const mins = rounded.getMinutes();
  const snapped = Math.floor(mins / 10) * 10;
  rounded.setMinutes(snapped, 0, 0);
  return rounded;
}

function defaultStartForDay(day: Date): string {
  const now = new Date();
  const base = new Date(day);
  if (
    format(now, "yyyy-MM-dd") === format(day, "yyyy-MM-dd")
  ) {
    return roundToTenMinutes(now).toISOString();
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
}: Props) {
  const [resourceCode, setResourceCode] = useState(RESOURCES[0]?.code ?? "DI");
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [partySize, setPartySize] = useState(1);
  const [durationHours, setDurationHours] = useState(1);
  const [startIso, setStartIso] = useState(() => defaultStartForDay(day));
  const [singaAction, setSingaAction] = useState<
    "none" | "staff_timer" | "guest_code"
  >("none");
  const [vipKind, setVipKind] = useState<"event" | "walk_in" | null>(null);
  const [vipAddon, setVipAddon] = useState<VipAddonCode | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<{
    reservation: Reservation;
    singaCode: string | null;
    staffTimerStarted: boolean;
    singaError: string | null;
  } | null>(null);

  const resource = resourceByCode(resourceCode);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      const nextResourceCode =
        defaults?.resourceCode ?? RESOURCES[0]?.code ?? "DI";
      const nextResource = resourceByCode(nextResourceCode);
      const minHours = nextResource?.minHours ?? 1;
      const maxHours = nextResource?.maxHours ?? minHours;
      const nextDuration = clampFullHourDuration(
        defaults?.durationHours ?? minHours,
        minHours,
        maxHours,
      );

      setResourceCode(nextResourceCode);
      setGuestName("");
      setGuestPhone("");
      setPartySize(nextResource?.capacityMin ?? 1);
      setDurationHours(nextDuration);
      setStartIso(defaults?.startsAt ?? defaultStartForDay(day));
      setSingaAction("none");
      setVipKind(null);
      setVipAddon(null);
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
    if (!resource) return;
    const timer = window.setTimeout(() => {
      setDurationHours((current) =>
        clampFullHourDuration(current, resource.minHours, resource.maxHours),
      );
      setPartySize((current) =>
        Math.min(Math.max(current, resource.capacityMin), resource.capacityMax),
      );
      if (resource.bookingType !== "vip") {
        setVipKind(null);
        setVipAddon(null);
      } else {
        setSingaAction("none");
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [resource]);

  const durationOptions = useMemo(() => {
    if (!resource) return [];
    const options: number[] = [];
    for (let h = Math.ceil(resource.minHours); h <= resource.maxHours; h += 1) {
      options.push(h);
    }
    return options;
  }, [resource]);

  const estimatedTotal = resource
    ? formatMoney(
        Math.round((resource.hourlyRateCents * durationHours * 60) / 60),
      )
    : null;

  const startLocalValue = format(new Date(startIso), "yyyy-MM-dd'T'HH:mm");
  const startDayValue = startLocalValue.slice(0, 10);
  const startTimeValue = startLocalValue.slice(11, 16);
  const submitLabel =
    resource?.bookingType === "karaoke" && singaAction === "staff_timer"
      ? "Create block + start room"
      : resource?.bookingType === "karaoke" && singaAction === "guest_code"
        ? "Create block + generate code"
        : "Add paid booking";

  if (!open) return null;

  async function submit() {
    if (!resource) return;
    if (!guestName.trim()) {
      setError("Guest name is required");
      return;
    }
    if (resource.bookingType === "vip" && !vipKind) {
      setError("Choose Event or Walk-in for VIP");
      return;
    }
    if (resource.bookingType === "vip" && vipKind === "walk_in" && !vipAddon) {
      setError("Walk-in VIP requires an add-on choice");
      return;
    }

    setSubmitting(true);
    setError(null);

    const res = await fetch("/api/reservations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        staffWalkIn: true,
        resourceCode,
        guestName: guestName.trim(),
        guestPhone: guestPhone.trim() || undefined,
        partySize,
        startsAt: startIso,
        durationMinutes: Math.round(durationHours * 60),
        markPaid: true,
        payAtVenue: false,
        singaMode:
          resource.bookingType === "karaoke" ? singaAction : undefined,
        vipBookingKind: resource.bookingType === "vip" ? vipKind : undefined,
        vipAddon:
          resource.bookingType === "vip" && vipKind === "walk_in"
            ? vipAddon
            : undefined,
      }),
    });

    const body = await res.json();
    setSubmitting(false);

    if (!res.ok) {
      setError(body.error ?? "Could not create booking");
      return;
    }

    setSuccess({
      reservation: body.reservation,
      singaCode: body.singaCode ?? null,
      staffTimerStarted:
        body.singaSession?.sessionCode === "STAFF" ||
        Boolean(body.singaSession?.sessionCode?.startsWith("STAFF:")),
      singaError: body.singaError ?? null,
    });
    onCreated(body.reservation);
  }

  function closeModal() {
    setGuestName("");
    setGuestPhone("");
    setSingaAction("none");
    setSuccess(null);
    setError(null);
    onClose();
  }

  return (
    <div className="staff-modal-backdrop" onClick={closeModal}>
      <div
        className="staff-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-labelledby="staff-booking-title"
      >
        <div className="staff-modal-header">
          <div>
            <h2 id="staff-booking-title">Paid walk-in</h2>
            <p>Add the booking after the guest has paid at the desk.</p>
          </div>
          <button type="button" className="icon-btn" onClick={closeModal} aria-label="Close">
            <X size={20} />
          </button>
        </div>

        {success ? (
          <div className="staff-modal-success">
            <p>
              <strong>{success.reservation.guestName}</strong> booked in{" "}
              {success.reservation.resourceName}
            </p>
            <p className="section-note">
              {success.reservation.confirmationCode} - until{" "}
              {format(new Date(success.reservation.endsAt), "h:mm a")}
            </p>
            {success.singaCode ? (
              <div className="staff-modal-code-box">
                <p>Karaoke room code</p>
                <p className="singa-code">{success.singaCode}</p>
                <p className="section-note">
                  Guest enters this on the room iPad to start.
                </p>
              </div>
            ) : success.staffTimerStarted ? (
              <div className="staff-modal-code-box">
                <p>Staff timer started</p>
                <p className="section-note">
                  The room is running directly in Singa with no guest code.
                </p>
              </div>
            ) : success.reservation.bookingType === "vip" ? (
              <p className="section-note">
                VIP booking added to the calendar - no Singa code needed.
              </p>
            ) : (
              <p className="section-note">
                Paid booking saved. Start the room or generate a code when the
                guest is ready.
              </p>
            )}
            {success.singaError && (
              <p className="form-error">{success.singaError}</p>
            )}
            <button type="button" className="btn primary full" onClick={closeModal}>
              Done
            </button>
          </div>
        ) : (
          <>
            <label className="field">
              <span>Room</span>
              <select
                value={resourceCode}
                onChange={(e) => setResourceCode(e.target.value)}
              >
                <optgroup label="Karaoke">
                  {RESOURCES.filter((r) => r.bookingType === "karaoke").map(
                    (room) => (
                      <option key={room.code} value={room.code}>
                        {resourcePublicName(room)}
                      </option>
                    ),
                  )}
                </optgroup>
                <optgroup label="VIP">
                  {RESOURCES.filter((r) => r.bookingType === "vip").map(
                    (room) => (
                      <option key={room.code} value={room.code}>
                        {resourcePublicName(room)}
                      </option>
                    ),
                  )}
                </optgroup>
              </select>
            </label>

            {resource?.bookingType === "vip" && (
              <fieldset className="staff-modal-payment">
                <legend>VIP booking type</legend>
                <label>
                  <input
                    type="radio"
                    name="vipKind"
                    checked={vipKind === "event"}
                    onChange={() => {
                      setVipKind("event");
                      setVipAddon(null);
                    }}
                  />
                  Event (no add-on)
                </label>
                <label>
                  <input
                    type="radio"
                    name="vipKind"
                    checked={vipKind === "walk_in"}
                    onChange={() => setVipKind("walk_in")}
                  />
                  Walk-in
                </label>
              </fieldset>
            )}

            {resource?.bookingType === "vip" && vipKind === "walk_in" && (
              <fieldset className="staff-modal-payment">
                <legend>VIP add-on</legend>
                {VIP_ADDONS.map((addon) => (
                  <label key={addon.code}>
                    <input
                      type="radio"
                      name="vipAddon"
                      checked={vipAddon === addon.code}
                      onChange={() => setVipAddon(addon.code)}
                    />
                    {addon.label}
                  </label>
                ))}
              </fieldset>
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

            <div className="staff-modal-grid">
              <label className="field">
                <span>Party size</span>
                <input
                  type="number"
                  min={resource?.capacityMin ?? 1}
                  max={resource?.capacityMax ?? 20}
                  value={partySize}
                  onChange={(e) => setPartySize(Number(e.target.value) || 1)}
                />
              </label>
              <label className="field">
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
              </label>
            </div>

            <div className="staff-start-fields">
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
                  step={600}
                  value={startTimeValue}
                  onChange={(event) => {
                    const [hours, minutes] = event.target.value.split(":").map(Number);
                    const next = new Date(startIso);
                    next.setHours(hours, minutes, 0, 0);
                    setStartIso(next.toISOString());
                  }}
                />
              </label>
            </div>

            {estimatedTotal && (
              <p className="staff-modal-total">Estimated total - {estimatedTotal}</p>
            )}

            {resource?.bookingType === "karaoke" && (
              <fieldset className="staff-modal-payment">
                <legend>Singa action</legend>
                <label>
                  <input
                    type="radio"
                    name="singaAction"
                    checked={singaAction === "none"}
                    onChange={() => setSingaAction("none")}
                  />
                  Save paid block
                </label>
                <label>
                  <input
                    type="radio"
                    name="singaAction"
                    checked={singaAction === "staff_timer"}
                    onChange={() => setSingaAction("staff_timer")}
                  />
                  Start room
                </label>
                <label>
                  <input
                    type="radio"
                    name="singaAction"
                    checked={singaAction === "guest_code"}
                    onChange={() => setSingaAction("guest_code")}
                  />
                  Generate code
                </label>
              </fieldset>
            )}

            {error && <p className="form-error">{error}</p>}

            <button
              type="button"
              className="btn primary full"
              disabled={submitting}
              onClick={submit}
            >
              {submitting ? "Saving..." : submitLabel}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
