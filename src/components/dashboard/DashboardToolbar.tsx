"use client";

import { format, addDays, subDays, isToday } from "date-fns";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";

export type TypeFilter = "all" | "karaoke" | "vip";
export type PaymentFilter = "all" | "paid" | "pending" | "venue_pending";

type Props = {
  day: Date;
  onDayChange: (d: Date) => void;
  typeFilter: TypeFilter;
  onTypeFilter: (t: TypeFilter) => void;
  paymentFilter: PaymentFilter;
  onPaymentFilter: (p: PaymentFilter) => void;
  search: string;
  onSearch: (s: string) => void;
  onRefresh: () => void;
  loading?: boolean;
  demoMode?: boolean;
};

export function DashboardToolbar({
  day,
  onDayChange,
  typeFilter,
  onTypeFilter,
  paymentFilter,
  onPaymentFilter,
  search,
  onSearch,
  onRefresh,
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
          <strong className="date-label">{format(day, "EEEE, MMMM d")}</strong>
        </div>

        <div className="toolbar-actions">
          {demoMode ? (
            <span className="demo-badge">
              Demo mode — bookings saved locally. Use date arrows to your booking day.
            </span>
          ) : (
            <span className="live-badge">Live — synced globally via Supabase</span>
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

        <select
          value={paymentFilter}
          onChange={(e) => onPaymentFilter(e.target.value as PaymentFilter)}
          aria-label="Payment status"
        >
          <option value="all">All payments</option>
          <option value="paid">Paid</option>
          <option value="pending">Pending (online)</option>
          <option value="venue_pending">Pay at venue</option>
        </select>

        <input
          type="search"
          placeholder="Search guest or confirmation…"
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          className="search-input"
        />
      </div>
    </header>
  );
}
