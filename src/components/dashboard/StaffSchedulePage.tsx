"use client";

import Image from "next/image";
import { useCallback, useEffect, useMemo, useState } from "react";
import { format } from "date-fns";
import { CalendarDays, History, Plus } from "lucide-react";
import { BookingHistory } from "@/components/dashboard/BookingHistory";
import {
  DashboardToolbar,
  type TypeFilter,
} from "@/components/dashboard/DashboardToolbar";
import { HostTimeline } from "@/components/dashboard/HostTimeline";
import { KaraokeHelpBanner } from "@/components/dashboard/KaraokeHelpBanner";
import { ReservationPanel } from "@/components/dashboard/ReservationPanel";
import { RoomLiveTimers } from "@/components/dashboard/RoomLiveTimers";
import { StaffBoardSummary } from "@/components/dashboard/StaffBoardSummary";
import {
  StaffBookingModal,
  type StaffBookingDefaults,
} from "@/components/dashboard/StaffBookingModal";
import { useReservations } from "@/hooks/useReservations";
import { isCompletedKioskExtension } from "@/lib/reservations/kiosk-extension-metadata";
import type { RoomLiveSession } from "@/lib/singa/session";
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

type RoomTimerRow = {
  resourceCode: string;
  resourceName: string;
  active: RoomLiveSession | null;
};

function liveSessionToReservation(room: RoomLiveSession): Reservation {
  const createdAt = room.activatedAt || new Date().toISOString();
  return {
    id: `live-singa-${room.resourceCode}-${room.sessionId}`,
    confirmationCode: "LIVE",
    reservationToken: null,
    resourceCode: room.resourceCode,
    resourceName: room.resourceName,
    bookingType: "karaoke",
    guestName: room.guestName,
    guestEmail: null,
    guestPhone: null,
    partySize: 1,
    startsAt: room.activatedAt,
    endsAt: room.expiresAt,
    durationMinutes: Math.max(1, Math.ceil(room.remainingSeconds / 60)),
    priceCents: 0,
    paymentStatus: "paid",
    status: "checked_in",
    notes: "Live Singa room without a local reservation",
    gotabReference: null,
    gotabTabUuid: null,
    gotabDepositTabUuid: null,
    gotabLastSyncAt: null,
    gotabSyncStatus: "live_singa",
    vipAddon: null,
    vipBookingKind: null,
    createdAt,
    updatedAt: createdAt,
  };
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
  const [bookingDefaults, setBookingDefaults] =
    useState<StaffBookingDefaults | null>(null);
  const [liveRooms, setLiveRooms] = useState<RoomLiveSession[]>([]);
  const { reservations, loading, error, demoMode, refetch } =
    useReservations(dayIso);

  const loadLiveRooms = useCallback(async () => {
    try {
      const res = await fetch(`/api/singa/rooms?day=${dayIso}`);
      const body = (await res.json()) as {
        rooms?: RoomTimerRow[];
      };
      if (!res.ok) return;
      setLiveRooms(
        (body.rooms ?? [])
          .map((room) => room.active)
          .filter((room): room is RoomLiveSession => Boolean(room)),
      );
    } catch {
      setLiveRooms([]);
    }
  }, [dayIso]);

  useEffect(() => {
    const initial = window.setTimeout(() => {
      void loadLiveRooms();
    }, 0);
    const refresh = window.setInterval(() => void loadLiveRooms(), 10_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(refresh);
    };
  }, [loadLiveRooms]);

  const filtered = useMemo(
    () =>
      reservations.filter((r) =>
        matchesFilters(r, typeFilter, search),
      ),
    [reservations, typeFilter, search],
  );

  const paidReservations = useMemo(
    () =>
      reservations.filter(
        (r) =>
          r.paymentStatus === "paid" &&
          !isCompletedKioskExtension(r.notes),
      ),
    [reservations],
  );

  const paidScheduleReservations = useMemo(
    () =>
      filtered.filter(
        (r) =>
          r.paymentStatus === "paid" &&
          !isCompletedKioskExtension(r.notes),
      ),
    [filtered],
  );

  const roomsInUse = useMemo(
    () => ({
      count: liveRooms.length,
      codes: liveRooms.map((room) => room.resourceCode).sort(),
    }),
    [liveRooms],
  );

  const timelineReservations = useMemo(() => {
    const existingIds = new Set(paidScheduleReservations.map((r) => r.id));
    const liveOnly = liveRooms
      .filter((room) => {
        if (room.reservationId && existingIds.has(room.reservationId)) {
          return false;
        }
        const liveStart = new Date(room.activatedAt).getTime();
        const liveEnd = new Date(room.expiresAt).getTime();
        return !paidScheduleReservations.some(
          (reservation) =>
            reservation.resourceCode === room.resourceCode &&
            new Date(reservation.startsAt).getTime() < liveEnd &&
            new Date(reservation.endsAt).getTime() > liveStart,
        );
      })
      .map((room) => liveSessionToReservation(room));
    return [...paidScheduleReservations, ...liveOnly].sort((a, b) =>
      a.startsAt.localeCompare(b.startsAt),
    );
  }, [liveRooms, paidScheduleReservations]);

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
            Bookings
          </button>
        </div>
        <button
          type="button"
          className="create-link staff-create-link"
          onClick={() => {
            setBookingDefaults(null);
            setBookingOpen(true);
          }}
        >
          <Plus size={18} /> Paid walk-in
        </button>
      </nav>

      <KaraokeHelpBanner />

      <StaffBookingModal
        open={bookingOpen}
        day={day}
        defaults={bookingDefaults}
        onClose={() => {
          setBookingOpen(false);
          setBookingDefaults(null);
        }}
        onCreated={(reservation: Reservation) => {
          void refetch();
          setStaffTab("schedule");
          setSelectedId(reservation.id);
          setHistorySelection(null);
          setBookingDefaults(null);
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
            roomsInUse={roomsInUse}
          />

          <div className="dashboard-main">
            <HostTimeline
              day={day}
              reservations={timelineReservations}
              selectedId={selectedId}
              onSelect={(id) => {
                if (id.startsWith("live-singa-")) return;
                setSelectedId(id);
                setHistorySelection(null);
              }}
              onCreateSlot={(slot) => {
                setBookingDefaults(slot);
                setBookingOpen(true);
                setSelectedId(null);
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
            onUpdated={() => {
              void refetch();
              void loadLiveRooms();
            }}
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
