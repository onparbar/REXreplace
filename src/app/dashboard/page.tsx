"use client";

import { useMemo, useState } from "react";
import { format } from "date-fns";
import Link from "next/link";
import { Plus } from "lucide-react";
import {
  DashboardToolbar,
  type PaymentFilter,
  type TypeFilter,
} from "@/components/dashboard/DashboardToolbar";
import { HostTimeline } from "@/components/dashboard/HostTimeline";
import { ReservationPanel } from "@/components/dashboard/ReservationPanel";
import { useReservations } from "@/hooks/useReservations";
import type { Reservation } from "@/lib/types/reservation";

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

export default function DashboardPage() {
  const [day, setDay] = useState(() => new Date());
  const dayIso = format(day, "yyyy-MM-dd");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { reservations, loading, error, demoMode, refetch } =
    useReservations(dayIso);

  const filtered = useMemo(
    () =>
      reservations.filter((r) =>
        matchesFilters(r, typeFilter, paymentFilter, search),
      ),
    [reservations, typeFilter, paymentFilter, search],
  );

  const selected =
    reservations.find((r) => r.id === selectedId) ?? null;

  return (
    <div className="dashboard-page">
      <nav className="top-nav">
        <Link href="/">← Home</Link>
        <span>Host calendar</span>
        <Link href="/book" className="create-link">
          <Plus size={16} /> New booking
        </Link>
      </nav>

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

      {error && <p className="form-error">{error}</p>}

      <div className="dashboard-main">
        <HostTimeline
          day={day}
          reservations={filtered}
          selectedId={selectedId}
          onSelect={setSelectedId}
        />
        <ReservationPanel
          reservation={selected}
          onClose={() => setSelectedId(null)}
          onUpdated={refetch}
        />
      </div>
    </div>
  );
}
