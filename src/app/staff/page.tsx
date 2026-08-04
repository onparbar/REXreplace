"use client";

import { useMemo, useState } from "react";
import { format } from "date-fns";
import { Plus } from "lucide-react";
import { BookingHistory } from "@/components/dashboard/BookingHistory";
import {
  DashboardToolbar,
  type PaymentFilter,
  type TypeFilter,
} from "@/components/dashboard/DashboardToolbar";
import { HostTimeline } from "@/components/dashboard/HostTimeline";
import { ReservationPanel } from "@/components/dashboard/ReservationPanel";
import { RoomLiveTimers } from "@/components/dashboard/RoomLiveTimers";
import { StaffBookingModal } from "@/components/dashboard/StaffBookingModal";
import { useReservations } from "@/hooks/useReservations";
import type { Reservation } from "@/lib/types/reservation";
import { cn } from "@/lib/utils";

function matchesFilters(
  r: Reservation,
  typeFilter: TypeFilter,
  paymentFilter: PaymentFilter,
  search: string,
): boolean {
  if (typeFilter !== "all" && r.bookingType !== typeFilter) return false;
  if (paymentFilter !== "all" && r.paymentStatus !== paymentFilter) return false;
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
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>("all");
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
        matchesFilters(r, typeFilter, paymentFilter, search),
      ),
    [reservations, typeFilter, paymentFilter, search],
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
    <div className="dashboard-page">
      <nav className="top-nav">
        <button
          type="button"
          className={cn(staffTab === "schedule" && "active")}
          onClick={() => setStaffTab("schedule")}
        >
          Schedule
        </button>
        <button
          type="button"
          className={cn(staffTab === "history" && "active")}
          onClick={() => setStaffTab("history")}
        >
          Booking history
        </button>
        <button
          type="button"
          className="create-link"
          onClick={() => setBookingOpen(true)}
        >
          <Plus size={18} /> New walk-in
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
            paymentFilter={paymentFilter}
            onPaymentFilter={setPaymentFilter}
            search={search}
            onSearch={setSearch}
            onRefresh={refetch}
            loading={loading}
            demoMode={demoMode}
          />

          {error && <p className="form-error">{formatDbError(error)}</p>}

          <RoomLiveTimers
            dayIso={dayIso}
            onSelectReservation={(id) => {
              setSelectedId(id);
              setHistorySelection(null);
            }}
            onUpdated={refetch}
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
