"use client";

import { format, addDays, parseISO, subDays } from "date-fns";
import { CalendarRange, ChevronLeft, ChevronRight, List, Plus } from "lucide-react";
import { StaffReservationSearch } from "@/components/dashboard/StaffReservationSearch";
import { BrandedCalendar } from "@/components/ui/BrandedCalendar";
import type { Reservation } from "@/lib/types/reservation";
import { todayInVenue } from "@/lib/venue-time";

export type TypeFilter = "all" | "karaoke" | "vip";

type Props = {
  day: Date;
  onDayChange: (d: Date) => void;
  typeFilter: TypeFilter;
  onTypeFilter: (t: TypeFilter) => void;
  search: string;
  onSearch: (s: string) => void;
  view: "timeline" | "agenda";
  onViewChange: (view: "timeline" | "agenda") => void;
  onNewBlock: () => void;
  searchResults: Reservation[];
  searchLoading: boolean;
  searchError: string | null;
  onSearchResultSelect: (reservation: Reservation) => void;
  demoMode?: boolean;
};

export function DashboardToolbar({
  day,
  onDayChange,
  typeFilter,
  onTypeFilter,
  search,
  onSearch,
  view,
  onViewChange,
  onNewBlock,
  searchResults,
  searchLoading,
  searchError,
  onSearchResultSelect,
  demoMode,
}: Props) {
  return (
    <header className="shift-toolbar">
        <div className="shift-date">
          <BrandedCalendar
            date={format(day, "yyyy-MM-dd")}
            onChange={(date) => onDayChange(parseISO(date))}
            label={format(day, "EEEE")}
            className="shift-calendar"
          />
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
            onClick={() => onDayChange(parseISO(todayInVenue()))}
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
        </div>
      <div className="shift-filter">
        <select
          value={typeFilter}
          onChange={(e) => onTypeFilter(e.target.value as TypeFilter)}
          aria-label="Booking type"
        >
          <option value="all">All spaces</option>
          <option value="karaoke">Karaoke</option>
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
          placeholder="Find booking"
          resultsId="staff-future-search-results"
          onSelect={onSearchResultSelect}
        />
      </div>
      <div className="shift-switch" role="group" aria-label="Schedule view">
        <button type="button" aria-pressed={view === "timeline"} onClick={() => onViewChange("timeline")} aria-label="Timeline" title="Timeline">
          <CalendarRange size={16} /><span>Timeline</span>
        </button>
        <button type="button" aria-pressed={view === "agenda"} onClick={() => onViewChange("agenda")} aria-label="Agenda" title="Agenda">
          <List size={16} /><span>Agenda</span>
        </button>
      </div>
      <button type="button" className="shift-create" onClick={onNewBlock}>
        <Plus size={17} /> New block
      </button>
      {demoMode && <span className="demo-badge">Demo mode: bookings saved locally.</span>}
    </header>
  );
}
