"use client";

import { MIN_STAFF_SEARCH_LENGTH } from "@/lib/reservations/staff-search";
import { bookingHistoryOriginNotes } from "@/lib/reservations/booking-origin";
import { staffBookingDateTime } from "@/lib/reservations/staff-booking-dates";
import type { Reservation } from "@/lib/types/reservation";
import {
  formatVenueTime,
  operatingDayInVenue,
  VENUE_TIMEZONE,
} from "@/lib/venue-time";

type SearchReservation = Pick<Reservation,
  "id" | "startsAt" | "notes" | "gotabSyncStatus" | "guestName" |
  "guestPhone" | "guestEmail" | "resourceName" | "createdAt"
>;

type Props<R extends SearchReservation> = {
  query: string;
  onQueryChange: (query: string) => void;
  results: R[];
  loading: boolean;
  error: string | null;
  heading: string;
  emptyMessage: string;
  placeholder: string;
  resultsId: string;
  onSelect: (reservation: R) => void;
  className?: string;
};

const resultDateFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: VENUE_TIMEZONE,
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
});

function formatResultDate(startsAt: string): string {
  const operatingDay = operatingDayInVenue(startsAt);
  return resultDateFormatter.format(
    new Date(`${operatingDay}T12:00:00.000Z`),
  );
}

function formatSearchPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  const local =
    digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (local.length !== 10) return phone;
  return `(${local.slice(0, 3)}) ${local.slice(3, 6)}-${local.slice(6)}`;
}

export function StaffReservationSearch<R extends SearchReservation>({
  query,
  onQueryChange,
  results,
  loading,
  error,
  heading,
  emptyMessage,
  placeholder,
  resultsId,
  onSelect,
  className,
}: Props<R>) {
  const open = query.trim().length >= MIN_STAFF_SEARCH_LENGTH;

  return (
    <div className={`staff-reservation-search${className ? ` ${className}` : ""}`}>
      <input
        type="search"
        placeholder={placeholder}
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        className="search-input"
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? resultsId : undefined}
      />

      {open && (
        <div
          id={resultsId}
          className="staff-search-results"
          aria-label={`${heading} search results`}
        >
          <div className="staff-search-results-heading">
            <strong>{heading}</strong>
            {!loading && !error && <span>{results.length}</span>}
          </div>

          {loading && <p className="staff-search-status">Searching...</p>}
          {!loading && error && (
            <p className="staff-search-status error">{error}</p>
          )}
          {!loading && !error && results.length === 0 && (
            <p className="staff-search-status">{emptyMessage}</p>
          )}
          {!loading && !error && results.length > 0 && (
            <div className="staff-search-result-list">
              {results.map((reservation) => {
                const originNotes = bookingHistoryOriginNotes(reservation);
                const contacts = [
                  reservation.guestPhone
                    ? formatSearchPhone(reservation.guestPhone)
                    : null,
                  reservation.guestEmail,
                ].filter((value): value is string => Boolean(value));

                return (
                  <button
                    type="button"
                    className="staff-search-result"
                    key={reservation.id}
                    onClick={() => onSelect(reservation)}
                  >
                    <span className="staff-search-result-person">
                      <strong>{reservation.guestName}</strong>
                      {originNotes.map((note) => (
                        <small className="staff-search-origin" key={note}>
                          {note}
                        </small>
                      ))}
                      {contacts.length > 0 && (
                        <span>{contacts.join(" | ")}</span>
                      )}
                    </span>
                    <span className="staff-search-result-booking">
                      <strong>{reservation.resourceName}</strong>
                      <span className="staff-search-date">
                        <b>Reservation for</b>{" "}
                        {formatResultDate(reservation.startsAt)}
                        {" | "}
                        {formatVenueTime(reservation.startsAt)}
                      </span>
                      <span className="staff-search-date">
                        <b>Booked on</b> {staffBookingDateTime(reservation.createdAt)}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
