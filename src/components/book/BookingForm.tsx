"use client";

import { useMemo, useState } from "react";
import { format, setHours, setMinutes } from "date-fns";
import { RESOURCES, VENUE_NAME, type ResourceDef } from "@/lib/constants";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

type TypeFilter = "all" | "karaoke" | "vip";

export function BookingForm() {
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [guests, setGuests] = useState(4);
  const [durationHours, setDurationHours] = useState(1);
  const [selectedResource, setSelectedResource] = useState<ResourceDef | null>(
    null,
  );
  const [startTime, setStartTime] = useState("19:00");
  const [guestName, setGuestName] = useState("");
  const [guestEmail, setGuestEmail] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rooms = useMemo(() => {
    return RESOURCES.filter((r) => {
      if (typeFilter === "all") return true;
      return r.bookingType === typeFilter;
    });
  }, [typeFilter]);

  const timeSlots = useMemo(() => {
    const slots: string[] = [];
    for (let h = 12; h < 23; h++) {
      for (let m = 0; m < 60; m += 10) {
        slots.push(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
      }
    }
    return slots;
  }, []);

  function selectRoom(room: ResourceDef) {
    setSelectedResource(room);
    setDurationHours(room.minHours);
    setGuests(Math.min(guests, room.capacityMax));
  }

  async function submitBooking() {
    if (!selectedResource || !guestName.trim()) {
      setError("Choose a room and enter your name");
      return;
    }
    if (!guestEmail.trim()) {
      setError("Email is required — we send your room code and confirmation");
      return;
    }
    if (!guestPhone.trim()) {
      setError("Phone is required for payment");
      return;
    }

    const [hh, mm] = startTime.split(":").map(Number);
    const starts = setMinutes(setHours(new Date(date), hh), mm);
    const durationMinutes = Math.round(durationHours * 60);

    setSubmitting(true);
    setError(null);

    const res = await fetch("/api/reservations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        resourceCode: selectedResource.code,
        guestName: guestName.trim(),
        guestEmail: guestEmail.trim(),
        guestPhone: guestPhone.trim(),
        partySize: guests,
        startsAt: starts.toISOString(),
        durationMinutes,
        checkout: true,
      }),
    });

    const body = await res.json();
    setSubmitting(false);

    if (!res.ok) {
      setError(body.error ?? "Booking failed");
      return;
    }

    if (body.payUrl) {
      window.location.href = body.payUrl;
      return;
    }

    setError("Booking created but no payment link was returned. Check the staff calendar.");
  }

  const hourly = selectedResource
    ? formatMoney(selectedResource.hourlyRateCents) + "/hr"
    : null;

  const estimatedTotal = selectedResource
    ? formatMoney(
        Math.round(
          (selectedResource.hourlyRateCents * durationHours * 60) / 60,
        ),
      )
    : null;

  return (
    <div className="book-layout">
      <header className="book-header">
        <h1>Plan your visit</h1>
        <p>{VENUE_NAME}</p>
      </header>

      <div className="book-filters">
        {(["all", "karaoke", "vip"] as const).map((t) => (
          <button
            key={t}
            type="button"
            className={cn("filter-chip", typeFilter === t && "active")}
            onClick={() => setTypeFilter(t)}
          >
            {t === "all" ? "All" : t === "karaoke" ? "Karaoke rooms" : "VIP rooms"}
          </button>
        ))}
      </div>

      <div className="book-controls">
        <label>
          Date
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label>
          Guests
          <input
            type="number"
            min={1}
            max={selectedResource?.capacityMax ?? 18}
            value={guests}
            onChange={(e) => setGuests(Number(e.target.value))}
          />
        </label>
        <label>
          Duration (hours)
          <input
            type="number"
            min={selectedResource?.minHours ?? 1}
            max={selectedResource?.maxHours ?? 6}
            step={0.5}
            value={durationHours}
            onChange={(e) => setDurationHours(Number(e.target.value))}
          />
        </label>
        <label>
          Start time
          <select value={startTime} onChange={(e) => setStartTime(e.target.value)}>
            {timeSlots.map((t) => (
              <option key={t} value={t}>
                {format(
                  setMinutes(
                    setHours(new Date(date), Number(t.split(":")[0])),
                    Number(t.split(":")[1]),
                  ),
                  "h:mm a",
                )}
              </option>
            ))}
          </select>
        </label>
      </div>

      <ul className="room-list">
        {rooms.map((room) => (
          <li key={room.code}>
            <button
              type="button"
              className={cn(
                "room-card",
                selectedResource?.code === room.code && "selected",
              )}
              onClick={() => selectRoom(room)}
            >
              <div className="room-card-body">
                <h3>{room.name}</h3>
                <p>
                  {room.bookingType === "karaoke" ? "Karaoke" : "VIP"} · up to{" "}
                  {room.capacityMax} guests · {room.minHours}–{room.maxHours} hrs
                </p>
              </div>
              <div className="room-card-price">
                from {formatMoney(room.hourlyRateCents)}/hr
              </div>
            </button>
          </li>
        ))}
      </ul>

      {selectedResource && (
        <section className="book-checkout">
          <h2>Your details</h2>
          <p className="section-note">
            {selectedResource.name} at {startTime} on {date} for {durationHours}h ·{" "}
            {estimatedTotal} ({hourly})
          </p>
          <p className="section-note">
            {selectedResource.bookingType === "karaoke"
              ? "After booking you'll pay online and get an email with your karaoke room code."
              : "After booking you'll pay online and receive a confirmation email."}
          </p>
          <label>
            Name
            <input
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              required
            />
          </label>
          <label>
            Email
            <input
              type="email"
              value={guestEmail}
              onChange={(e) => setGuestEmail(e.target.value)}
              required
            />
          </label>
          <label>
            Phone
            <input
              type="tel"
              value={guestPhone}
              onChange={(e) => setGuestPhone(e.target.value)}
              placeholder="+1..."
              required
            />
          </label>

          <div className="checkout-buttons">
            <button
              type="button"
              className="btn primary"
              disabled={submitting}
              onClick={submitBooking}
            >
              {submitting ? "Booking…" : `Book & pay ${estimatedTotal}`}
            </button>
          </div>
        </section>
      )}

      {error && <p className="form-error">{error}</p>}
    </div>
  );
}
