"use client";

import { format, addDays, parseISO, subDays } from "date-fns";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { StaffReservationSearch } from "@/components/dashboard/StaffReservationSearch";
import { BrandedCalendar } from "@/components/ui/BrandedCalendar";
import type { Reservation } from "@/lib/types/reservation";
import { cn } from "@/lib/utils";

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

        <StaffReservationSearch
          query={search}
          onQueryChange={onSearch}
          results={searchResults}
          loading={searchLoading}
          error={searchError}
          heading="Future reservations"
          emptyMessage="No future paid reservations found."
          placeholder="Name, phone, email, or code..."
          resultsId="staff-future-search-results"
          onSelect={onSearchResultSelect}
        />
      </div>
    </header>
  );
}
