"use client";

import Image from "next/image";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import { format, parseISO } from "date-fns";
import { Brush, CalendarDays, History, LogOut, Plus } from "lucide-react";
import { BookingHistory } from "@/components/dashboard/BookingHistory";
import { RexHistoryPanel } from "@/components/dashboard/RexHistoryPanel";
import { isRexHistoryReservation, type RexHistoryReservation } from "@/lib/types/booking-history";
import {
  DashboardToolbar,
  type TypeFilter,
} from "@/components/dashboard/DashboardToolbar";
import {
  HostTimeline,
  type TimelineMoveRequest,
} from "@/components/dashboard/HostTimeline";
import { KaraokeHelpBanner } from "@/components/dashboard/KaraokeHelpBanner";
import { ReservationPanel } from "@/components/dashboard/ReservationPanel";
import { useRoomCleaningAlerts } from "@/components/dashboard/RoomCleaningBanner";
import { armStaffAlertSound } from "@/components/dashboard/staff-alert-sound";
import { RoomLiveTimers } from "@/components/dashboard/RoomLiveTimers";
import { StaffBoardSummary } from "@/components/dashboard/StaffBoardSummary";
import { ScheduleSyncNotice } from "@/components/dashboard/ScheduleSyncNotice";
import { StaffRescheduleDialog } from "@/components/dashboard/StaffRescheduleDialog";
import {
  StaffBookingModal,
  type StaffBookingDefaults,
} from "@/components/dashboard/StaffBookingModal";
import { useReservations } from "@/hooks/useReservations";
import { isCompletedKioskExtension } from "@/lib/reservations/kiosk-extension-metadata";
import {
  MIN_STAFF_SEARCH_LENGTH,
  reservationMatchesStaffSearch,
} from "@/lib/reservations/staff-search";
import type { RoomLiveSession } from "@/lib/singa/session";
import type { Reservation } from "@/lib/types/reservation";
import { cn } from "@/lib/utils";
import {
  formatVenueTime,
  operatingDayInVenue,
  todayInVenue,
} from "@/lib/venue-time";

const CleaningHistory = dynamic(() => import("@/components/dashboard/CleaningHistory").then((module) => module.CleaningHistory), {
  loading: () => <p role="status">Loading cleaning report...</p>,
});

function matchesFilters(
  r: Reservation,
  typeFilter: TypeFilter,
  search: string,
): boolean {
  if (typeFilter !== "all" && r.bookingType !== typeFilter) return false;
  return reservationMatchesStaffSearch(r, search);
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

type FutureSearchState = {
  query: string;
  reservations: Reservation[];
  loading: boolean;
  error: string | null;
};

type PendingStaffMove = {
  reservation: Reservation;
  targetResourceCode: string;
  targetStartsAt: string;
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
    enteredByEmployeeName: null,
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

export default function StaffSchedulePage({ employeeName }: { employeeName: string }) {
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key === "onpar-staff-session-change") window.location.reload();
    };
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener("storage", changed);
    window.addEventListener("pageshow", restored);
    return () => {
      window.removeEventListener("storage", changed);
      window.removeEventListener("pageshow", restored);
    };
  }, []);

  async function signOut() {
    setSigningOut(true);
    setSignOutError(null);
    try {
      const response = await fetch("/api/staff/logout", { method: "POST" });
      if (!response.ok) throw new Error("Sign-out failed");
      try { window.localStorage.setItem("onpar-staff-session-change", String(Date.now())); } catch { /* Storage can be unavailable on locked-down kiosks. */ }
      window.location.replace("/staff/login");
    } catch {
      setSignOutError("Could not sign out. Check the connection and try again.");
      setSigningOut(false);
    }
  }
  const [staffTab, setStaffTab] = useState<"schedule" | "history" | "cleaning">("schedule");
  const [day, setDay] = useState(() => new Date());
  const dayIso = format(day, "yyyy-MM-dd");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [search, setSearch] = useState("");
  const [futureSearch, setFutureSearch] = useState<FutureSearchState>({
    query: "",
    reservations: [],
    loading: false,
    error: null,
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    armStaffAlertSound();
    const arm = () => armStaffAlertSound();
    window.addEventListener("pointerdown", arm, { once: true });
    window.addEventListener("keydown", arm, { once: true });
    return () => {
      window.removeEventListener("pointerdown", arm);
      window.removeEventListener("keydown", arm);
    };
  }, []);
  const [historySelection, setHistorySelection] = useState<Reservation | null>(
    null,
  );
  const [rexHistorySelection, setRexHistorySelection] = useState<RexHistoryReservation | null>(null);
  const [bookingOpen, setBookingOpen] = useState(false);
  const [bookingDefaults, setBookingDefaults] =
    useState<StaffBookingDefaults | null>(null);
  const [liveRooms, setLiveRooms] = useState<RoomLiveSession[]>([]);
  const [pendingMove, setPendingMove] = useState<PendingStaffMove | null>(null);
  const [moveBusy, setMoveBusy] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [moveSuccess, setMoveSuccess] = useState<string | null>(null);
  const roomCleaning = useRoomCleaningAlerts();
  const { reservations, loading, error, demoMode, refetch, scheduleHealth, scheduleFetchedAt } =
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

  const normalizedSearch = search.trim();

  useEffect(() => {
    if (normalizedSearch.length < MIN_STAFF_SEARCH_LENGTH) return;

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setFutureSearch({
        query: normalizedSearch,
        reservations: [],
        loading: true,
        error: null,
      });
      try {
        const response = await fetch(
          `/api/reservations?futureSearch=${encodeURIComponent(normalizedSearch)}`,
          { cache: "no-store", signal: controller.signal },
        );
        const body = (await response.json()) as {
          reservations?: Reservation[];
          error?: string;
        };
        if (!response.ok) {
          throw new Error(body.error || "Reservation search failed");
        }
        setFutureSearch({
          query: normalizedSearch,
          reservations: body.reservations ?? [],
          loading: false,
          error: null,
        });
      } catch (searchError) {
        if (controller.signal.aborted) return;
        setFutureSearch({
          query: normalizedSearch,
          reservations: [],
          loading: false,
          error:
            searchError instanceof Error
              ? searchError.message
              : "Reservation search failed",
        });
      }
    }, 250);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [normalizedSearch]);

  const currentFutureSearch = futureSearch.query === normalizedSearch;
  const futureSearchResults = currentFutureSearch
    ? futureSearch.reservations
    : [];
  const futureSearchLoading =
    normalizedSearch.length >= MIN_STAFF_SEARCH_LENGTH &&
    (!currentFutureSearch || futureSearch.loading);

  const selectSearchResult = useCallback((reservation: Reservation) => {
    setStaffTab("schedule");
    setDay(parseISO(operatingDayInVenue(reservation.startsAt)));
    setTypeFilter("all");
    setSearch("");
    setSelectedId(reservation.id);
    setHistorySelection(null);
  }, []);

  const filtered = useMemo(
    () =>
      reservations.filter((r) => matchesFilters(r, typeFilter, search)),
    [reservations, typeFilter, search],
  );

  const paidReservations = useMemo(
    () =>
      reservations.filter(
        (r) =>
          r.paymentStatus === "paid" && r.status !== "cancelled" && r.status !== "no_show" && !isCompletedKioskExtension(r.notes),
      ),
    [reservations],
  );

  const paidScheduleReservations = useMemo(
    () =>
      filtered.filter(
        (r) =>
          r.paymentStatus === "paid" && r.status !== "cancelled" && r.status !== "no_show" && !isCompletedKioskExtension(r.notes),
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

  const requestReservationMove = useCallback(
    (move: TimelineMoveRequest) => {
      const reservation = paidScheduleReservations.find(
        (row) => row.id === move.reservationId,
      );
      if (!reservation) return;
      setMoveError(null);
      setMoveSuccess(null);
      setPendingMove({
        reservation,
        targetResourceCode: move.resourceCode,
        targetStartsAt: move.startsAt,
      });
    },
    [paidScheduleReservations],
  );

  const confirmReservationMove = useCallback(async () => {
    if (!pendingMove) return;
    setMoveBusy(true);
    setMoveError(null);
    try {
      const response = await fetch(
        `/api/reservations/${pendingMove.reservation.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            startsAt: pendingMove.targetStartsAt,
            resourceCode: pendingMove.targetResourceCode,
            expectedUpdatedAt: pendingMove.reservation.updatedAt,
          }),
        },
      );
      const body = (await response.json()) as {
        reservation?: Reservation;
        error?: string;
      };
      if (!response.ok || !body.reservation) {
        throw new Error(body.error || "Could not move reservation");
      }

      setSelectedId(body.reservation.id);
      setPendingMove(null);
      setMoveSuccess(
        `${body.reservation.guestName} moved to ${body.reservation.resourceName}, ${formatVenueTime(body.reservation.startsAt)}-${formatVenueTime(body.reservation.endsAt)}.`,
      );
      await refetch();
      await loadLiveRooms();
    } catch (moveFailure) {
      setMoveError(
        moveFailure instanceof Error
          ? moveFailure.message
          : "Could not move reservation",
      );
    } finally {
      setMoveBusy(false);
    }
  }, [pendingMove, refetch, loadLiveRooms]);

  useEffect(() => {
    if (!moveSuccess) return;
    const timer = window.setTimeout(() => setMoveSuccess(null), 6_000);
    return () => window.clearTimeout(timer);
  }, [moveSuccess]);

  const selected =
    staffTab === "schedule"
      ? (paidScheduleReservations.find((r) => r.id === selectedId) ?? null)
      : historySelection;

  function showEditedReservation(reservation: Reservation) {
    setDay(parseISO(operatingDayInVenue(reservation.startsAt)));
    setStaffTab("schedule");
    setSelectedId(reservation.id);
    setHistorySelection(null);
    setSearch("");
    setTypeFilter("all");
    setMoveSuccess(`${reservation.guestName} updated to ${formatVenueTime(reservation.startsAt)}-${formatVenueTime(reservation.endsAt)}.`);
  }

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
          <button type="button" className={cn("staff-nav-tab", staffTab === "cleaning" && "active")} onClick={() => setStaffTab("cleaning")}>
            <Brush size={16} /> Cleaning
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
          <Plus size={18} /> Create block
        </button>
        <div className="staff-account">
          <span className="staff-account-name"><small>Signed in as</small><strong>{employeeName}</strong></span>
          <button type="button" className="btn secondary staff-sign-out" onClick={() => void signOut()} disabled={signingOut}>
            <LogOut size={16} aria-hidden /> {signingOut ? "Signing out..." : "Sign out"}
          </button>
        </div>
      </nav>
      {signOutError && <p className="form-error" role="alert">{signOutError}</p>}
      {roomCleaning.error && <p className="form-error" role="alert">{roomCleaning.error}</p>}

      <KaraokeHelpBanner />
      {staffTab === "cleaning" && <CleaningHistory />}

      <StaffBookingModal
        open={bookingOpen}
        day={day}
        defaults={bookingDefaults}
        onClose={() => {
          setBookingOpen(false);
          setBookingDefaults(null);
        }}
        onCreated={(reservations: Reservation[]) => {
          void refetch();
          setStaffTab("schedule");
          setSelectedId(reservations.at(-1)?.id ?? null);
          setHistorySelection(null);
          setBookingDefaults(null);
        }}
      />

      {pendingMove && (
        <StaffRescheduleDialog
          reservation={pendingMove.reservation}
          targetResourceCode={pendingMove.targetResourceCode}
          targetStartsAt={pendingMove.targetStartsAt}
          busy={moveBusy}
          error={moveError}
          onCancel={() => {
            if (moveBusy) return;
            setPendingMove(null);
            setMoveError(null);
          }}
          onConfirm={() => void confirmReservationMove()}
        />
      )}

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
            searchResults={futureSearchResults}
            searchLoading={futureSearchLoading}
            searchError={currentFutureSearch ? futureSearch.error : null}
            onSearchResultSelect={selectSearchResult}
            loading={loading}
            demoMode={demoMode}
          />

          {error && <p className="form-error">{formatDbError(error)}</p>}

          <ScheduleSyncNotice
            reservations={paidReservations}
            health={scheduleHealth}
            fetchedAt={scheduleFetchedAt}
            onSelect={(id) => {
              setSelectedId(id);
              setHistorySelection(null);
              setSearch("");
              setTypeFilter("all");
            }}
          />

          {moveSuccess && (
            <p className="staff-reschedule-success" role="status">
              {moveSuccess}
            </p>
          )}

          <StaffBoardSummary
            dayIso={dayIso}
            reservations={paidReservations}
            roomsInUse={roomsInUse}
          />

          <div className="dashboard-main dashboard-main-schedule">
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
              onMoveReservation={requestReservationMove}
              cleaningAlerts={
                dayIso === todayInVenue() ? roomCleaning.alerts : []
              }
              cleaningBusyId={roomCleaning.busyId}
              onRoomCleaned={roomCleaning.markCleaned}
            />
            <ReservationPanel
              reservation={selected}
              onClose={() => {
                setSelectedId(null);
                setHistorySelection(null);
              }}
              onUpdated={refetch}
              onTimesEdited={showEditedReservation}
            />
          </div>

          <RoomLiveTimers
            dayIso={dayIso}
            reservations={paidScheduleReservations}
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
            selectedId={rexHistorySelection?.id ?? selected?.id ?? null}
            onSelect={(reservation) => {
              if (isRexHistoryReservation(reservation)) {
                setRexHistorySelection(reservation);
                setHistorySelection(null);
              } else {
                setRexHistorySelection(null);
                setHistorySelection(reservation);
              }
              setSelectedId(null);
            }}
          />
          {rexHistorySelection && (
            <RexHistoryPanel reservation={rexHistorySelection} onClose={() => setRexHistorySelection(null)} />
          )}
          <ReservationPanel
            reservation={selected}
            onClose={() => setHistorySelection(null)}
            onUpdated={refetch}
            onTimesEdited={showEditedReservation}
          />
        </div>
      )}
    </div>
  );
}
