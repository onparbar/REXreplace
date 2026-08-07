"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { format, parseISO } from "date-fns";
import { CalendarDays, ChevronLeft, Check, ExternalLink } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { VENUE_LOGO_URL, VENUE_NAME } from "@/lib/constants";
import { formatMoney, formatTimeRange } from "@/lib/format";
import { todayInVenue } from "@/lib/venue-time";
import { cn } from "@/lib/utils";

type AvailableSlot = {
  startsAt: string;
  label: string;
};

type CustomerModifyReservation = {
  id: string;
  confirmationCode: string;
  resourceCode: string;
  resourceName: string;
  bookingType: string;
  guestName: string;
  guestEmail: string | null;
  partySize: number;
  startsAt: string;
  endsAt: string;
  durationMinutes: number;
  priceCents: number;
  paymentStatus: string;
  status: string;
};

type ModifyPayload = {
  reservation: CustomerModifyReservation;
  date: string;
  slots: AvailableSlot[];
  modifiable: boolean;
  reason: string | null;
  faqUrl: string;
};

type Props = {
  reservationId: string;
  token: string;
};

const SLOTS_PER_PAGE = 12;

export function ModifyReservationClient({ reservationId, token }: Props) {
  const [payload, setPayload] = useState<ModifyPayload | null>(null);
  const [date, setDate] = useState(() => todayInVenue());
  const [selectedStartsAt, setSelectedStartsAt] = useState<string | null>(null);
  const [slotPage, setSlotPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const loadReservation = useCallback(
    async (nextDate?: string) => {
      if (!reservationId || !token) {
        setError("This modification link is missing reservation details.");
        setLoading(false);
        return;
      }

      setLoading(true);
      setError(null);
      const params = new URLSearchParams({ token });
      if (nextDate) params.set("date", nextDate);
      const res = await fetch(
        `/api/reservations/${reservationId}/modify?${params.toString()}`,
      );
      const body = (await res.json()) as ModifyPayload & { error?: string };
      setLoading(false);

      if (!res.ok) {
        setError(body.error ?? "Could not load this reservation.");
        setPayload(null);
        return;
      }

      setPayload(body);
      setDate(body.date);
      setSelectedStartsAt((current) => {
        if (current && body.slots.some((slot) => slot.startsAt === current)) {
          return current;
        }
        return body.slots[0]?.startsAt ?? null;
      });
      setSlotPage(0);
    },
    [reservationId, token],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadReservation();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadReservation]);

  const pagedSlots = useMemo(() => {
    const slots = payload?.slots ?? [];
    return slots.slice(
      slotPage * SLOTS_PER_PAGE,
      slotPage * SLOTS_PER_PAGE + SLOTS_PER_PAGE,
    );
  }, [payload?.slots, slotPage]);
  const totalPages = Math.max(
    1,
    Math.ceil((payload?.slots.length ?? 0) / SLOTS_PER_PAGE),
  );

  async function handleDateChange(value: string) {
    setDate(value);
    setSaved(false);
    await loadReservation(value);
  }

  async function saveChange() {
    if (!selectedStartsAt) return;
    setSaving(true);
    setError(null);
    setSaved(false);

    const res = await fetch(`/api/reservations/${reservationId}/modify`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, startsAt: selectedStartsAt }),
    });
    const body = (await res.json()) as ModifyPayload & { error?: string };
    setSaving(false);

    if (!res.ok) {
      setError(body.error ?? "Could not modify this reservation.");
      return;
    }

    setPayload(body);
    setDate(body.date);
    setSelectedStartsAt(body.reservation.startsAt);
    setSaved(true);
  }

  const currentPayload = payload;
  const reservation = currentPayload?.reservation ?? null;

  return (
    <main className="modify-shell">
      <header className="modify-topbar">
        <Link href="/" className="customer-icon-btn" aria-label="Back to booking">
          <ChevronLeft size={22} />
        </Link>
        <Image
          src={VENUE_LOGO_URL}
          alt={VENUE_NAME}
          width={260}
          height={52}
          className="customer-logo-img"
          priority
        />
        <span className="customer-topbar-spacer" />
      </header>

      <section className="modify-panel">
        <p className="customer-details-kicker">Reservation changes</p>
        <h1>Modify your reservation</h1>
        <p className="modify-copy">
          Choose a new available time for the same room and duration. No new
          payment is required.
        </p>

        {loading ? (
          <p className="section-note">Loading reservation...</p>
        ) : error && !payload ? (
          <p className="form-error">{error}</p>
        ) : currentPayload && reservation ? (
          <>
            <div className="modify-summary">
              <div>
                <span>Booking</span>
                <strong>{reservation.confirmationCode}</strong>
              </div>
              <div>
                <span>Room</span>
                <strong>{reservation.resourceName}</strong>
              </div>
              <div>
                <span>Current time</span>
                <strong>
                  {format(parseISO(reservation.startsAt), "EEE MMM d")} -{" "}
                  {formatTimeRange(reservation.startsAt, reservation.endsAt)}
                </strong>
              </div>
              <div>
                <span>Purchase</span>
                <strong>
                  {formatMoney(reservation.priceCents)} -{" "}
                  {reservation.paymentStatus.replace(/_/g, " ")}
                </strong>
              </div>
            </div>

            {saved && (
              <div className="modify-success" role="status">
                <Check size={18} />
                Reservation updated. Your paid booking now reflects this time.
              </div>
            )}

            {!currentPayload.modifiable ? (
              <p className="form-error">
                {currentPayload.reason ??
                  "This reservation cannot be modified online."}
              </p>
            ) : (
              <>
                <label className="modify-date-field">
                  <span>Select a date</span>
                  <CalendarDays size={18} />
                  <input
                    type="date"
                    value={date}
                    min={todayInVenue()}
                    onChange={(e) => void handleDateChange(e.target.value)}
                  />
                </label>

                <h2 className="customer-details-subhead">Available times</h2>
                {currentPayload.slots.length === 0 ? (
                  <p className="form-error">
                    No conflict-free times are available for this date.
                  </p>
                ) : (
                  <div className="modify-time-grid">
                    {pagedSlots.map((slot) => (
                      <button
                        key={slot.startsAt}
                        type="button"
                        className={cn(
                          "customer-time-slot",
                          selectedStartsAt === slot.startsAt && "active",
                        )}
                        onClick={() => {
                          setSelectedStartsAt(slot.startsAt);
                          setSaved(false);
                        }}
                      >
                        <strong>{slot.label}</strong>
                        <span>{reservation.durationMinutes} min</span>
                      </button>
                    ))}
                  </div>
                )}

                {totalPages > 1 && (
                  <div className="modify-pagination">
                    <button
                      type="button"
                      className="customer-filter"
                      disabled={slotPage === 0}
                      onClick={() => setSlotPage((page) => Math.max(0, page - 1))}
                    >
                      Earlier
                    </button>
                    <span>
                      {slotPage + 1} / {totalPages}
                    </span>
                    <button
                      type="button"
                      className="customer-filter"
                      disabled={slotPage >= totalPages - 1}
                      onClick={() => setSlotPage((page) => page + 1)}
                    >
                      Later
                    </button>
                  </div>
                )}

                {error && <p className="form-error">{error}</p>}
                <button
                  type="button"
                  className="customer-cta"
                  disabled={
                    !selectedStartsAt ||
                    saving ||
                    currentPayload.slots.length === 0
                  }
                  onClick={saveChange}
                >
                  {saving ? "Saving..." : "Update reservation for free"}
                </button>
              </>
            )}

            <a
              href={currentPayload.faqUrl}
              target="_blank"
              rel="noreferrer"
              className="modify-faq-link"
            >
              Karaoke FAQ <ExternalLink size={15} />
            </a>
          </>
        ) : null}
      </section>
    </main>
  );
}
