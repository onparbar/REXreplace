"use client";

import { format, addDays, parseISO, subDays } from "date-fns";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { BrandedCalendar } from "@/components/ui/BrandedCalendar";
import { MIN_STAFF_SEARCH_LENGTH } from "@/lib/reservations/staff-search";
import type { Reservation } from "@/lib/types/reservation";
import { cn } from "@/lib/utils";
import {
  formatVenueTime,
  operatingDayInVenue,
  VENUE_TIMEZONE,
} from "@/lib/venue-time";

export type TypeFilter = "all" | "karaoke" | "vip";

type Props = {
  day: Date;
  onDayChange: (d: Date) => void;
  typeFilter: TypeFilter;
  onTypeFilter: (t: TypeFilter) => void;
  search: string;
  onSearch: (s: string) => void;
  onRefresh: () => void;
  searchResults: Reservation[];
  searchLoading: boolean;
  searchError: string | null;
  onSearchResultSelect: (reservation: Reservation) => void;
  loading?: boolean;
  demoMode?: boolean;
};

const searchResultDateFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: VENUE_TIMEZONE,
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
});

function formatSearchResultDate(startsAt: string): string {
  const operatingDay = operatingDayInVenue(startsAt);
  return searchResultDateFormatter.format(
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

export function DashboardToolbar({
  day,
  onDayChange,
  typeFilter,
  onTypeFilter,
  search,
  onSearch,
  onRefresh,
  searchResults,
  searchLoading,
  searchError,
  onSearchResultSelect,
  loading,
  demoMode,
}: Props) {
  const searchOpen = search.trim().length >= MIN_STAFF_SEARCH_LENGTH;

  return (
    <header className="dashboard-toolbar">
      <div className="toolbar-row">
        <div className="date-nav">
          <button
            type="button"
            className="icon-btn"
            onClick={() => onDayChange(subDays(day, 1))}
            aria-label="Previous day"
          >
            <ChevronLeft size={20} />
          </button>
          <button
            type="button"
            className="today-btn"
            onClick={() => onDayChange(new Date())}
          >
            Today
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => onDayChange(addDays(day, 1))}
            aria-label="Next day"
          >
            <ChevronRight size={20} />
          </button>
          <BrandedCalendar
            date={format(day, "yyyy-MM-dd")}
            onChange={(date) => onDayChange(parseISO(date))}
            label="Jump to date"
            className="staff-jump-calendar"
          />
          <strong className="date-label">{format(day, "EEEE, MMMM d")}</strong>
        </div>

        <div className="toolbar-actions">
          {demoMode && (
            <span className="demo-badge">
              Demo mode — bookings saved locally. Use date arrows to your booking day.
            </span>
          )}
          <button
            type="button"
            className="icon-btn"
            onClick={onRefresh}
            disabled={loading}
            aria-label="Refresh"
          >
            <RefreshCw size={18} className={cn(loading && "spin")} />
          </button>
        </div>
      </div>

      <div className="toolbar-filters">
        <select
          value={typeFilter}
          onChange={(e) => onTypeFilter(e.target.value as TypeFilter)}
          aria-label="Booking type"
        >
          <option value="all">All types</option>
          <option value="karaoke">Karaoke rooms</option>
          <option value="vip">VIP</option>
        </select>

        <div className="staff-reservation-search">
          <input
            type="search"
            placeholder="Name, phone, email, or code..."
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            className="search-input"
            autoComplete="off"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={searchOpen}
            aria-controls={searchOpen ? "staff-search-results" : undefined}
          />

          {searchOpen && (
            <div
              id="staff-search-results"
              className="staff-search-results"
              aria-label="Future reservation search results"
            >
              <div className="staff-search-results-heading">
                <strong>Future reservations</strong>
                {!searchLoading && !searchError && (
                  <span>{searchResults.length}</span>
                )}
              </div>

              {searchLoading && (
                <p className="staff-search-status">Searching...</p>
              )}
              {!searchLoading && searchError && (
                <p className="staff-search-status error">{searchError}</p>
              )}
              {!searchLoading && !searchError && searchResults.length === 0 && (
                <p className="staff-search-status">
                  No future paid reservations found.
                </p>
              )}
              {!searchLoading && !searchError && searchResults.length > 0 && (
                <div className="staff-search-result-list">
                  {searchResults.map((reservation) => {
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
                        onClick={() => onSearchResultSelect(reservation)}
                      >
                        <span className="staff-search-result-person">
                          <strong>{reservation.guestName}</strong>
                          {contacts.length > 0 && (
                            <span>{contacts.join(" | ")}</span>
                          )}
                        </span>
                        <span className="staff-search-result-booking">
                          <strong>{reservation.resourceName}</strong>
                          <span>
                            {formatSearchResultDate(reservation.startsAt)}
                            {" | "}
                            {formatVenueTime(reservation.startsAt)}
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
      </div>
    </header>
  );
}
