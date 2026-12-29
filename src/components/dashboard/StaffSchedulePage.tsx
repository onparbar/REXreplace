"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { format, parseISO } from "date-fns";
import { Brush, CalendarDays, History, LogOut, Plus, RefreshCw } from "lucide-react";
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
import type { RoomRow } from "./RoomLiveTimers";
import { ShiftRoomPanel } from "./ShiftRoomPanel";
import { useMobileStaffView } from "./useStaffDetailSheet";
import "./shift-board.css";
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
  const [day, setDay] = useState(() => parseISO(todayInVenue()));
  const mobile = useMobileStaffView();
  const [view, setView] = useState<"agenda" | "timeline" | null>(null);
  const scheduleView = view ?? (mobile ? "agenda" : "timeline");
  const [roomCode, setRoomCode] = useState<string | null>(null);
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
  const [roomFeed, setRoomFeed] = useState<{ day: string; rows: RoomRow[]; error?: string } | null>(null);
  const roomRequest = useRef<AbortController | null>(null);
  const roomRows = roomFeed?.day === dayIso ? roomFeed.rows : undefined;
  const roomError = roomFeed?.day === dayIso ? roomFeed.error : undefined;
  const liveRooms = useMemo(() => roomRows?.flatMap(row => row.active ? [row.active] : []) ?? [], [roomRows]);
  const [pendingMove, setPendingMove] = useState<PendingStaffMove | null>(null);
  const [moveBusy, setMoveBusy] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [moveSuccess, setMoveSuccess] = useState<string | null>(null);
  const roomCleaning = useRoomCleaningAlerts();
  const { reservations, loading, error, demoMode, refetch, scheduleHealth, scheduleFetchedAt } =
    useReservations(dayIso);

  const loadLiveRooms = useCallback(async (background = false) => {
    if (background && roomRequest.current) return;
    roomRequest.current?.abort();
    const request = new AbortController();
    roomRequest.current = request;
    try {
      const res = await fetch(`/api/singa/rooms?day=${dayIso}`, { cache: "no-store",
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]) });
      const body = await res.json() as { rooms?: RoomRow[] };
      if (!res.ok || !Array.isArray(body.rooms)) throw new Error();
      if (request === roomRequest.current) setRoomFeed({ day: dayIso, rows: body.rooms });
    } catch {
      if (request === roomRequest.current) setRoomFeed({
        day: dayIso, rows: [], error: "Room timers unavailable. Refresh to verify room status.",
      });
    } finally {
      if (request === roomRequest.current) roomRequest.current = null;
    }
  }, [dayIso]);

  useEffect(() => {
    const initial = window.setTimeout(() => {
      void loadLiveRooms();
    }, 0);
    const refresh = window.setInterval(() => void loadLiveRooms(true), 10_000);
    return () => {
      roomRequest.current?.abort();
      window.clearTimeout(initial);
      window.clearInterval(refresh);
    };
  }, [loadLiveRooms]);

  async function refreshBoard() {
    await Promise.all([refetch(), loadLiveRooms()]);
  }

  function openBooking(defaults: StaffBookingDefaults | null) {
    setRoomCode(null);
    setSelectedId(null);
    setHistorySelection(null);
    setBookingDefaults(defaults);
    setBookingOpen(true);
  }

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
    <div className="dashboard-page staff-dashboard-page shift-board">
      <nav className="shift-header" aria-label="Staff dashboard">
        <strong className="shift-wordmark">On Par</strong>
        <div className="shift-tabs" role="group" aria-label="Staff views">
          <button
            type="button"
            aria-pressed={staffTab === "schedule"}
            onClick={() => setStaffTab("schedule")}
          >
            <CalendarDays size={16} />
            Schedule
          </button>
          <button
            type="button"
            aria-pressed={staffTab === "history"}
            onClick={() => setStaffTab("history")}
          >
            <History size={16} />
            Bookings
          </button>
          <button type="button" aria-pressed={staffTab === "cleaning"} onClick={() => setStaffTab("cleaning")}>
            <Brush size={16} /> Cleaning
            {roomCleaning.alerts.length > 0 && <span className="shift-alert-count">{roomCleaning.alerts.length}</span>}
          </button>
        </div>
        <div className="shift-account">
          {staffTab === "schedule" ? (
            <button type="button" onClick={() => void refreshBoard()} disabled={loading} aria-label="Refresh" title="Refresh schedule and timers">
              <RefreshCw size={16} className={cn(loading && "spin")} />
            </button>
          ) : <button type="button" onClick={() => openBooking(null)}><Plus size={16} /> New block</button>}
          <strong title={employeeName}>{employeeName}</strong>
          <button type="button" onClick={() => void signOut()} disabled={signingOut} aria-label="Sign out" title="Sign out">
            <LogOut size={16} aria-hidden /> <span>{signingOut ? "Signing out..." : "Sign out"}</span>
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
        onClose={(created) => {
          setBookingOpen(false);
          setBookingDefaults(null);
          if (created) {
            setDay(parseISO(operatingDayInVenue(created.startsAt)));
            setSelectedId(created.id);
          }
        }}
        onCreated={() => {
          void refreshBoard();
          setStaffTab("schedule");
          setSearch("");
          setTypeFilter("all");
          setHistorySelection(null);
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
            view={scheduleView}
            onViewChange={setView}
            onNewBlock={() => openBooking(null)}
            searchResults={futureSearchResults}
            searchLoading={futureSearchLoading}
            searchError={currentFutureSearch ? futureSearch.error : null}
            onSearchResultSelect={selectSearchResult}
            demoMode={demoMode}
          />

          {error && <p className="form-error">{formatDbError(error)}</p>}
          {roomError && <p className="form-error" role="alert">{roomError}</p>}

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

          <div className="dashboard-main dashboard-main-schedule">
            <HostTimeline
              view={scheduleView}
              rooms={roomRows}
              onOpenRoom={(code) => { setSelectedId(null); setRoomCode(code); }}
              day={day}
              reservations={timelineReservations}
              selectedId={selectedId}
              onSelect={(id) => {
                if (id.startsWith("live-singa-")) return;
                setSelectedId(id);
                setHistorySelection(null);
              }}
              onCreateSlot={openBooking}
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
              onUpdated={refreshBoard}
              onTimesEdited={showEditedReservation}
            />
          </div>

          <StaffBoardSummary
            dayIso={dayIso}
            reservations={paidReservations}
            roomsInUse={roomRows && !roomError ? roomsInUse : null}
          />
          {roomCode && <ShiftRoomPanel
            key={roomCode}
            dayIso={dayIso}
            code={roomCode}
            room={roomRows?.find(row => row.resourceCode === roomCode)}
            reservations={paidReservations.filter(row => row.resourceCode === roomCode)}
            cleaning={dayIso === todayInVenue() && roomCleaning.alerts.some(a => a.resourceCode === roomCode)}
            onClose={() => setRoomCode(null)}
            onNewBlock={() => openBooking({ resourceCode: roomCode })}
            onSelectReservation={(id) => {
              setRoomCode(null);
              setSearch("");
              setTypeFilter("all");
              setSelectedId(id);
              setHistorySelection(null);
            }}
            onUpdated={refreshBoard}
          />}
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
