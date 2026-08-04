"use client";

import Image from "next/image";
import { useMemo, useState } from "react";
import { format } from "date-fns";
import { CalendarDays, History, Plus } from "lucide-react";
import { BookingHistory } from "@/components/dashboard/BookingHistory";
import {
  DashboardToolbar,
  type TypeFilter,
} from "@/components/dashboard/DashboardToolbar";
import { HostTimeline } from "@/components/dashboard/HostTimeline";
import { ReservationPanel } from "@/components/dashboard/ReservationPanel";
import { RoomLiveTimers } from "@/components/dashboard/RoomLiveTimers";
import { StaffBoardSummary } from "@/components/dashboard/StaffBoardSummary";
import { StaffBookingModal } from "@/components/dashboard/StaffBookingModal";
import { useReservations } from "@/hooks/useReservations";
import type { Reservation } from "@/lib/types/reservation";
import { cn } from "@/lib/utils";

function matchesFilters(
  r: Reservation,
  typeFilter: TypeFilter,
  search: string,
): boolean {
  if (typeFilter !== "all" && r.bookingType !== typeFilter) return false;
  if (search.trim()) {
    const q = search.toLowerCase();
    if (
      !r.guestName.toLowerCase().includes(q) &&
      !r.confirmationCode.toLowerCase().includes(q)
    ) {
      return false;
    }
  }
  return true;
}

function formatDbError(message: string | null): string | null {
  if (!message) return null;
  if (
    message.includes("schema cache") ||
    message.includes("Could not find the table")
  ) {
    return "Database tables are missing. In Supabase open SQL Editor, paste and run supabase/setup-all.sql from this project, then refresh.";
  }
  return message;
}

export default function StaffSchedulePage() {
  const [staffTab, setStaffTab] = useState<"schedule" | "history">("schedule");
  const [day, setDay] = useState(() => new Date());
  const dayIso = format(day, "yyyy-MM-dd");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [historySelection, setHistorySelection] = useState<Reservation | null>(
    null,
  );
  const [bookingOpen, setBookingOpen] = useState(false);

  const { reservations, loading, error, demoMode, refetch } =
    useReservations(dayIso);

  const filtered = useMemo(
    () =>
      reservations.filter((r) =>
        matchesFilters(r, typeFilter, search),
      ),
    [reservations, typeFilter, search],
  );

  const paidReservations = useMemo(
    () => reservations.filter((r) => r.paymentStatus === "paid"),
    [reservations],
  );

  const paidScheduleReservations = useMemo(
    () => filtered.filter((r) => r.paymentStatus === "paid"),
    [filtered],
  );

  const selected =
    staffTab === "schedule"
      ? (paidScheduleReservations.find((r) => r.id === selectedId) ?? null)
      : historySelection;

  return (
    <div className="dashboard-page staff-dashboard-page">
      <nav className="top-nav staff-top-nav">
        <div className="staff-brand">
          <div className="staff-brand-logo">
            <Image
              src="/images/on-par-tap-logo.png"
              alt="On Par"
              width={80}
              height={40}
              priority
            />
          </div>
          <div>
            <p>On Par</p>
            <strong>Karaoke Studio Board</strong>
          </div>
        </div>
        <div className="staff-nav-tabs" role="tablist" aria-label="Staff views">
          <button
            type="button"
            className={cn("staff-nav-tab", staffTab === "schedule" && "active")}
            onClick={() => setStaffTab("schedule")}
          >
            <CalendarDays size={16} />
            Schedule
          </button>
          <button
            type="button"
            className={cn("staff-nav-tab", staffTab === "history" && "active")}
            onClick={() => setStaffTab("history")}
          >
            <History size={16} />
            Booking history
          </button>
        </div>
        <button
          type="button"
          className="create-link staff-create-link"
          onClick={() => setBookingOpen(true)}
        >
          <Plus size={18} /> Paid walk-in
        </button>
      </nav>

      <StaffBookingModal
        open={bookingOpen}
        day={day}
        onClose={() => setBookingOpen(false)}
        onCreated={(reservation: Reservation) => {
          void refetch();
          setStaffTab("schedule");
          setSelectedId(reservation.id);
          setHistorySelection(null);
        }}
      />

      {staffTab === "schedule" && (
        <>
          <DashboardToolbar
            day={day}
            onDayChange={setDay}
            typeFilter={typeFilter}
            onTypeFilter={setTypeFilter}
            search={search}
            onSearch={setSearch}
            onRefresh={refetch}
            loading={loading}
            demoMode={demoMode}
          />

          {error && <p className="form-error">{formatDbError(error)}</p>}

          <StaffBoardSummary
            dayIso={dayIso}
            reservations={paidReservations}
          />

          <div className="dashboard-main">
            <HostTimeline
              day={day}
              reservations={paidScheduleReservations}
              selectedId={selectedId}
              onSelect={(id) => {
                setSelectedId(id);
                setHistorySelection(null);
              }}
            />
            <ReservationPanel
              reservation={selected}
              onClose={() => {
                setSelectedId(null);
                setHistorySelection(null);
              }}
              onUpdated={refetch}
            />
          </div>

          <RoomLiveTimers
            dayIso={dayIso}
            onSelectReservation={(id) => {
              setSelectedId(id);
              setHistorySelection(null);
            }}
            onUpdated={refetch}
          />
        </>
      )}

      {staffTab === "history" && (
        <div className="dashboard-main dashboard-main-history">
          <BookingHistory
            selectedId={selected?.id ?? null}
            onSelect={(reservation) => {
              setHistorySelection(reservation);
              setSelectedId(null);
            }}
          />
          <ReservationPanel
            reservation={selected}
            onClose={() => setHistorySelection(null)}
            onUpdated={refetch}
          />
        </div>
      )}
    </div>
  );
}
