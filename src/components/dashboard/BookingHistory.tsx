"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  addWeeks,
  endOfWeek,
  format,
  parseISO,
  startOfWeek,
  subWeeks,
} from "date-fns";
import {
  ArrowUpRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { StaffReservationSearch } from "@/components/dashboard/StaffReservationSearch";
import { BrandedCalendar } from "@/components/ui/BrandedCalendar";
import {
  formatMoney,
  formatTimeRange,
  statusLabel,
} from "@/lib/format";
import {
  bookingHistoryOriginNotes,
} from "@/lib/reservations/booking-origin";
import {
  bookingHistorySource,
  bookingHistorySourceLabel,
  filterBookingHistoryView,
  groupReservationsByHistoryDay,
  historyDateForReservation,
  isHistoricalBooking,
  isLegacyRexVipBooking,
  legacyRexVipSelectionLabel,
  sortReservationsForHistory,
  type BookingHistoryDateBasis,
  type BookingHistorySource,
  type BookingHistoryView,
} from "@/lib/reservations/history";
import { MIN_STAFF_SEARCH_LENGTH } from "@/lib/reservations/staff-search";
import type { Reservation } from "@/lib/types/reservation";
import { vipAddonShortLabel } from "@/lib/vip-addons";
import { cn } from "@/lib/utils";
import { todayInVenue, VENUE_TIMEZONE } from "@/lib/venue-time";

type Props = {
  selectedId: string | null;
  onSelect: (reservation: Reservation) => void;
};

type RangeMode = "week" | "custom";
type CreatedHistoryLayout = "days" | "activity";

type BookingRoomGroup = {
  resourceCode: string;
  resourceName: string;
  bookingType: Reservation["bookingType"];
  reservations: Reservation[];
  totalGuests: number;
};

type PastSearchState = {
  query: string;
  reservations: Reservation[];
  loading: boolean;
  error: string | null;
};

function weekRange(anchor: Date) {
  const start = startOfWeek(anchor, { weekStartsOn: 1 });
  const end = endOfWeek(anchor, { weekStartsOn: 1 });
  return { start, end };
}

const bookedAtFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: VENUE_TIMEZONE,
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

const bookedDateFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: VENUE_TIMEZONE,
  month: "short",
  day: "numeric",
  year: "numeric",
});

const bookedTimeFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: VENUE_TIMEZONE,
  hour: "numeric",
  minute: "2-digit",
});

function durationLabel(minutes: number): string {
  const hours = minutes / 60;
  return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} hr`;
}

function LegacyRexVipSelection({ reservation }: { reservation: Reservation }) {
  const selection = legacyRexVipSelectionLabel(reservation);
  if (!selection) return null;

  return (
    <span className="legacy-rex-vip-cell">
      <strong>{selection}</strong>
      <small>Original REX selection</small>
    </span>
  );
}

function BookingOriginNotes({ reservation }: { reservation: Reservation }) {
  const labels = bookingHistoryOriginNotes(reservation);
  if (labels.length === 0) return null;

  return (
    <span className="booking-origin-notes">
      {labels.map((label) => (
        <small key={label}>{label}</small>
      ))}
    </span>
  );
}

function roomGroupsForReservations(
  reservations: Reservation[],
): BookingRoomGroup[] {
  const byRoom = new Map<
    string,
    Omit<BookingRoomGroup, "totalGuests">
  >();

  for (const reservation of reservations) {
    const existing = byRoom.get(reservation.resourceCode);
    if (existing) {
      existing.reservations.push(reservation);
    } else {
      byRoom.set(reservation.resourceCode, {
        resourceCode: reservation.resourceCode,
        resourceName: reservation.resourceName,
        bookingType: reservation.bookingType,
        reservations: [reservation],
      });
    }
  }

  return [...byRoom.values()]
    .map((group) => ({
      ...group,
      reservations: [...group.reservations].sort((a, b) =>
        a.startsAt.localeCompare(b.startsAt),
      ),
      totalGuests: group.reservations.reduce(
        (sum, reservation) => sum + reservation.partySize,
        0,
      ),
    }))
    .sort((a, b) => {
      const reservationDiff = b.reservations.length - a.reservations.length;
      if (reservationDiff !== 0) return reservationDiff;
      return a.resourceName.localeCompare(b.resourceName);
    });
}

function roomExpansionKey(day: string, resourceCode: string): string {
  return `${day}:${resourceCode}`;
}

type BookingRoomListProps = {
  day: string;
  dateBasis: BookingHistoryDateBasis;
  reservations: Reservation[];
  selectedId: string | null;
  expandedRooms: Set<string>;
  onToggleRoom: (roomKey: string) => void;
  onSelect: (reservation: Reservation) => void;
};

function BookingRoomList({
  day,
  dateBasis,
  reservations,
  selectedId,
  expandedRooms,
  onToggleRoom,
  onSelect,
}: BookingRoomListProps) {
  const roomGroups = roomGroupsForReservations(reservations);

  if (roomGroups.length === 0) {
    return (
      <p className="booking-day-empty">
        No bookings recorded for this day.
      </p>
    );
  }

  return (
    <div className="booking-room-list booking-day-room-list">
      {roomGroups.map((group) => {
        const roomKey = roomExpansionKey(day, group.resourceCode);
        const expanded = expandedRooms.has(roomKey);
        const first = group.reservations[0];
        const last = group.reservations[group.reservations.length - 1];
        const firstReservationDay = first
          ? format(parseISO(first.startsAt), "MMM d")
          : "";
        const lastReservationDay = last
          ? format(parseISO(last.startsAt), "MMM d")
          : "";
        const roomWindow =
          dateBasis === "created"
            ? firstReservationDay === lastReservationDay
              ? firstReservationDay
              : `${firstReservationDay} - ${lastReservationDay}`
            : first && last
              ? formatTimeRange(first.startsAt, last.endsAt)
              : "";
        const detailsId = `room-bookings-${day}-${group.resourceCode}`;

        return (
          <article key={group.resourceCode} className="booking-room-item">
            <button
              type="button"
              className="booking-room-row"
              aria-expanded={expanded}
              aria-controls={detailsId}
              onClick={() => onToggleRoom(roomKey)}
            >
              <span className="booking-room-name">{group.resourceName}</span>
              <span className="booking-room-summary">
                {group.reservations.length}{" "}
                {group.reservations.length === 1
                  ? "reservation"
                  : "reservations"}{" "}
                · {group.totalGuests} guests ·{" "}
                {group.bookingType === "vip" ? "VIP" : "Karaoke"}
              </span>
              <span className="booking-room-window">{roomWindow}</span>
              <ChevronDown
                size={18}
                className={cn("booking-room-chevron", expanded && "open")}
                aria-hidden
              />
            </button>

            {expanded && (
              <div id={detailsId} className="booking-room-details">
                <table className="booking-room-table">
                  <thead>
                    <tr>
                      {dateBasis === "created" && <th>Booked</th>}
                      <th>Reservation</th>
                      <th>Time</th>
                      <th>Guest</th>
                      <th>Type</th>
                      <th>Source</th>
                      <th>VIP add-on</th>
                      <th>Payment</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {group.reservations.map((reservation) => (
                      <tr
                        key={reservation.id}
                        className={cn(
                          selectedId === reservation.id && "selected",
                        )}
                        onClick={() => onSelect(reservation)}
                      >
                        {dateBasis === "created" && (
                          <td className="booking-created-at">
                            <strong>
                              {bookedTimeFormatter.format(
                                parseISO(reservation.createdAt),
                              )}
                            </strong>
                          </td>
                        )}
                        <td>
                          {format(
                            parseISO(reservation.startsAt),
                            "EEE MMM d",
                          )}
                        </td>
                        <td>
                          {formatTimeRange(
                            reservation.startsAt,
                            reservation.endsAt,
                          )}
                        </td>
                        <td>{reservation.guestName}</td>
                        <td>
                          {reservation.bookingType === "vip"
                            ? "VIP"
                            : "Karaoke"}
                        </td>
                        <td className="booking-source-cell">
                          <span
                            className={cn(
                              "booking-source-badge",
                              `source-${bookingHistorySource(reservation)}`,
                            )}
                          >
                            {bookingHistorySourceLabel(reservation)}
                          </span>
                          <BookingOriginNotes reservation={reservation} />
                        </td>
                        <td>
                          {reservation.bookingType === "vip" ? (
                            isLegacyRexVipBooking(reservation) ? (
                              <LegacyRexVipSelection reservation={reservation} />
                            ) : reservation.vipAddon ? (
                              <span className="addon-badge">
                                {vipAddonShortLabel(reservation.vipAddon)}
                              </span>
                            ) : (
                              <span className="addon-badge muted">
                                {reservation.vipBookingKind === "event"
                                  ? "Event booking"
                                  : "Configured minimum"}
                              </span>
                            )
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>{reservation.paymentStatus.replace(/_/g, " ")}</td>
                        <td>{statusLabel(reservation.status)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}

export function BookingHistory({ selectedId, onSelect }: Props) {
  const [anchor, setAnchor] = useState(() => new Date());
  const [mode, setMode] = useState<RangeMode>("week");
  const [dateBasis, setDateBasis] =
    useState<BookingHistoryDateBasis>("created");
  const [historyView, setHistoryView] =
    useState<BookingHistoryView>("bookings");
  const [createdLayout, setCreatedLayout] =
    useState<CreatedHistoryLayout>("days");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [latestReservation, setLatestReservation] =
    useState<Reservation | null>(null);
  const [expandedRooms, setExpandedRooms] = useState<Set<string>>(
    () => new Set(),
  );
  const [expandedDays, setExpandedDays] = useState<Set<string>>(
    () => new Set([todayInVenue()]),
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<"all" | "karaoke" | "vip">("all");
  const [pastSearch, setPastSearch] = useState("");
  const [pastSearchState, setPastSearchState] = useState<PastSearchState>({
    query: "",
    reservations: [],
    loading: false,
    error: null,
  });

  const { start, end } = useMemo(() => weekRange(anchor), [anchor]);
  const fromIso =
    mode === "week"
      ? format(start, "yyyy-MM-dd")
      : customFrom || format(start, "yyyy-MM-dd");
  const toIso =
    mode === "week"
      ? format(end, "yyyy-MM-dd")
      : customTo || format(end, "yyyy-MM-dd");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/reservations?from=${fromIso}&to=${toIso}&dateBasis=${dateBasis}`,
      );
      const body = (await res.json()) as {
        reservations?: Reservation[];
        latestReservation?: Reservation | null;
        error?: string;
      };
      if (!res.ok) throw new Error(body.error ?? "Failed to load");
      setReservations(body.reservations ?? []);
      setLatestReservation(body.latestReservation ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    }
    setLoading(false);
  }, [dateBasis, fromIso, toIso]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const normalizedPastSearch = pastSearch.trim();

  useEffect(() => {
    if (normalizedPastSearch.length < MIN_STAFF_SEARCH_LENGTH) return;

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setPastSearchState({
        query: normalizedPastSearch,
        reservations: [],
        loading: true,
        error: null,
      });
      try {
        const response = await fetch(
          `/api/reservations?pastSearch=${encodeURIComponent(normalizedPastSearch)}`,
          { cache: "no-store", signal: controller.signal },
        );
        const body = (await response.json()) as {
          reservations?: Reservation[];
          error?: string;
        };
        if (!response.ok) {
          throw new Error(body.error || "Reservation search failed");
        }
        setPastSearchState({
          query: normalizedPastSearch,
          reservations: body.reservations ?? [],
          loading: false,
          error: null,
        });
      } catch (searchError) {
        if (controller.signal.aborted) return;
        setPastSearchState({
          query: normalizedPastSearch,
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
  }, [normalizedPastSearch]);

  const currentPastSearch = pastSearchState.query === normalizedPastSearch;
  const pastSearchResults = useMemo(() => {
    const results = currentPastSearch ? pastSearchState.reservations : [];
    return results.filter((reservation) => {
      if (typeFilter !== "all" && reservation.bookingType !== typeFilter) {
        return false;
      }
      return true;
    });
  }, [currentPastSearch, pastSearchState.reservations, typeFilter]);
  const pastSearchLoading =
    normalizedPastSearch.length >= MIN_STAFF_SEARCH_LENGTH &&
    (!currentPastSearch || pastSearchState.loading);

  const filtered = useMemo(() => {
    return reservations.filter((r) => {
      if (typeFilter !== "all" && r.bookingType !== typeFilter) return false;
      return true;
    });
  }, [reservations, typeFilter]);

  const bookingActivity = useMemo(
    () =>
      sortReservationsForHistory(
        filterBookingHistoryView(filtered, historyView),
        "created",
      ),
    [filtered, historyView],
  );

  const dayReservations = useMemo(
    () =>
      dateBasis === "created"
        ? filterBookingHistoryView(filtered, historyView)
        : filtered,
    [dateBasis, filtered, historyView],
  );

  const dayGroups = useMemo(
    () =>
      groupReservationsByHistoryDay(
        dayReservations,
        fromIso,
        toIso,
        dateBasis,
      ),
    [dateBasis, dayReservations, fromIso, toIso],
  );

  const activityCounts = useMemo(() => {
    const counts: Record<BookingHistorySource, number> = {
      gotab: 0,
      rex: 0,
      staff: 0,
      event: 0,
      checkout: 0,
      cancelled: 0,
      other: 0,
    };
    for (const reservation of filtered) {
      counts[bookingHistorySource(reservation)] += 1;
    }
    return counts;
  }, [filtered]);

  const selectedLocation = useMemo(() => {
    if (!selectedId) return null;
    for (const group of dayGroups) {
      const reservation = group.reservations.find(
        (candidate) => candidate.id === selectedId,
      );
      if (reservation) {
        return {
          day: historyDateForReservation(reservation, dateBasis),
          roomKey: roomExpansionKey(group.date, reservation.resourceCode),
        };
      }
    }
    return null;
  }, [dateBasis, dayGroups, selectedId]);

  const visibleExpandedDays = useMemo(() => {
    const next = new Set(expandedDays);
    if (selectedLocation) next.add(selectedLocation.day);
    return next;
  }, [expandedDays, selectedLocation]);

  const visibleExpandedRooms = useMemo(() => {
    const next = new Set(expandedRooms);
    if (selectedLocation) next.add(selectedLocation.roomKey);
    return next;
  }, [expandedRooms, selectedLocation]);

  function toggleDay(day: string) {
    setExpandedDays((current) => {
      const next = new Set(current);
      if (next.has(day)) {
        next.delete(day);
      } else {
        next.add(day);
      }
      return next;
    });
  }

  function toggleRoom(roomKey: string) {
    setExpandedRooms((current) => {
      const next = new Set(current);
      if (next.has(roomKey)) {
        next.delete(roomKey);
      } else {
        next.add(roomKey);
      }
      return next;
    });
  }

  return (
    <section className="booking-history">
      {latestReservation && (
        <article
          className="booking-latest-summary"
          aria-label="Latest paid booking"
        >
          <div className="booking-latest-person">
            <span>
              Latest paid booking - {bookingHistorySourceLabel(latestReservation)}
            </span>
            <strong>{latestReservation.guestName}</strong>
            <small>
              Booked {bookedAtFormatter.format(parseISO(latestReservation.createdAt))}
            </small>
            <BookingOriginNotes reservation={latestReservation} />
          </div>
          <div className="booking-latest-facts">
            <span>
              <strong>{latestReservation.resourceName}</strong>
              {latestReservation.confirmationCode}
            </span>
            <span>
              <strong>
                {format(parseISO(latestReservation.startsAt), "EEE, MMM d")}
              </strong>
              {formatTimeRange(
                latestReservation.startsAt,
                latestReservation.endsAt,
              )}
            </span>
            <span>
              <strong>{durationLabel(latestReservation.durationMinutes)}</strong>
              {latestReservation.partySize} guest
              {latestReservation.partySize === 1 ? "" : "s"}
            </span>
            <span>
              <strong>{formatMoney(latestReservation.priceCents)}</strong>
              Paid
            </span>
          </div>
          <button
            type="button"
            className="btn secondary booking-latest-open"
            onClick={() => onSelect(latestReservation)}
          >
            Open <ArrowUpRight size={16} />
          </button>
        </article>
      )}

      <div className="booking-history-toolbar">
        <div className="booking-history-control-row booking-history-control-row-primary">
          <div className="booking-history-basis">
            <span>Show by</span>
            <div role="group" aria-label="Date range basis">
              <button
                type="button"
                className={cn("chip", dateBasis === "created" && "active")}
                aria-pressed={dateBasis === "created"}
                onClick={() => setDateBasis("created")}
              >
                Date booked
              </button>
              <button
                type="button"
                className={cn("chip", dateBasis === "reservation" && "active")}
                aria-pressed={dateBasis === "reservation"}
                onClick={() => setDateBasis("reservation")}
              >
                Reservation date
              </button>
            </div>
          </div>

          {dateBasis === "created" && (
            <div
              className="booking-history-layout"
              role="group"
              aria-label="Date booked layout"
            >
              <button
                type="button"
                className={cn("chip", createdLayout === "days" && "active")}
                aria-pressed={createdLayout === "days"}
                onClick={() => setCreatedLayout("days")}
              >
                By day
              </button>
              <button
                type="button"
                className={cn(
                  "chip",
                  createdLayout === "activity" && "active",
                )}
                aria-pressed={createdLayout === "activity"}
                onClick={() => setCreatedLayout("activity")}
              >
                Activity details
              </button>
            </div>
          )}

          {dateBasis === "created" && (
            <div
              className="booking-history-view"
              role="group"
              aria-label="Booking history rows"
            >
              <button
                type="button"
                className={cn("chip", historyView === "bookings" && "active")}
                aria-pressed={historyView === "bookings"}
                onClick={() => setHistoryView("bookings")}
              >
                Paid
              </button>
              <button
                type="button"
                className={cn("chip", historyView === "attempts" && "active")}
                aria-pressed={historyView === "attempts"}
                onClick={() => setHistoryView("attempts")}
              >
                Unpaid / cancelled
              </button>
              <button
                type="button"
                className={cn("chip", historyView === "all" && "active")}
                aria-pressed={historyView === "all"}
                onClick={() => setHistoryView("all")}
              >
                All
              </button>
            </div>
          )}

          <div className="booking-history-filters">
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}
              aria-label="Booking type"
            >
              <option value="all">All types</option>
              <option value="karaoke">Karaoke</option>
              <option value="vip">VIP</option>
            </select>
            <StaffReservationSearch
              query={pastSearch}
              onQueryChange={setPastSearch}
              results={pastSearchResults}
              loading={pastSearchLoading}
              error={currentPastSearch ? pastSearchState.error : null}
              heading="Past reservations"
              emptyMessage="No past paid reservations found."
              placeholder="Search past name, phone, email, or code..."
              resultsId="staff-past-search-results"
              onSelect={onSelect}
              className="booking-history-search"
            />
          </div>
        </div>

        <div className="booking-history-control-row booking-history-control-row-period">
          <div className="booking-history-range">
            <button
              type="button"
              className={cn("chip", mode === "week" && "active")}
              onClick={() => setMode("week")}
            >
              Week
            </button>
            <button
              type="button"
              className={cn("chip", mode === "custom" && "active")}
              onClick={() => setMode("custom")}
            >
              Custom range
            </button>
          </div>

          {mode === "week" ? (
            <div className="booking-history-week-nav">
              <button
                type="button"
                className="icon-btn"
                onClick={() => setAnchor(subWeeks(anchor, 1))}
                aria-label="Previous week"
              >
                <ChevronLeft size={18} />
              </button>
              <strong>
                {format(start, "MMM d")} - {format(end, "MMM d, yyyy")}
              </strong>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setAnchor(addWeeks(anchor, 1))}
                aria-label="Next week"
              >
                <ChevronRight size={18} />
              </button>
              <button
                type="button"
                className="today-btn"
                onClick={() => setAnchor(new Date())}
              >
                This week
              </button>
            </div>
          ) : (
            <div className="booking-history-custom">
              <BrandedCalendar
                date={customFrom || format(start, "yyyy-MM-dd")}
                label="From"
                onChange={setCustomFrom}
                className="booking-history-calendar"
              />
              <BrandedCalendar
                date={customTo || format(end, "yyyy-MM-dd")}
                minDate={customFrom || undefined}
                label="To"
                align="end"
                onChange={setCustomTo}
                className="booking-history-calendar"
              />
              <button type="button" className="btn secondary" onClick={load}>
                Apply
              </button>
            </div>
          )}

          {dateBasis === "created" && (
            <div
              className="booking-history-source-summary"
              aria-label="Booking activity sources"
            >
              <span><strong>{activityCounts.gotab}</strong> GoTab</span>
              <span><strong>{activityCounts.rex}</strong> REX</span>
              <span><strong>{activityCounts.staff}</strong> Staff</span>
              <span><strong>{activityCounts.event}</strong> Events</span>
              <span>
                <strong>
                  {activityCounts.checkout + activityCounts.cancelled}
                </strong>{" "}
                Unpaid / cancelled
              </span>
            </div>
          )}
        </div>
      </div>

      {error && <p className="form-error">{error}</p>}
      {loading && <p className="section-note">Loading bookings…</p>}

      {!loading && dateBasis === "created" && createdLayout === "activity" && (
        <div className="booking-activity-table-wrap">
          {bookingActivity.length === 0 ? (
            <p className="booking-history-empty">No bookings in this range</p>
          ) : (
            <table className="booking-activity-table">
              <thead>
                <tr>
                  <th>Booked</th>
                  <th>Guest</th>
                  <th>Room</th>
                  <th>Reservation</th>
                  <th>Time</th>
                  <th>Length</th>
                  <th>Source</th>
                  <th>Payment</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {bookingActivity.map((reservation) => (
                  <tr
                    key={reservation.id}
                    className={cn(
                      selectedId === reservation.id && "selected",
                      !isHistoricalBooking(reservation) && "not-booked",
                    )}
                    onClick={() => onSelect(reservation)}
                  >
                    <td className="booking-created-at">
                      <strong>
                        {bookedDateFormatter.format(parseISO(reservation.createdAt))}
                      </strong>
                      <span>
                        {bookedTimeFormatter.format(parseISO(reservation.createdAt))}
                      </span>
                    </td>
                    <td>{reservation.guestName}</td>
                    <td>{reservation.resourceName}</td>
                    <td>
                      {format(parseISO(reservation.startsAt), "EEE, MMM d")}
                    </td>
                    <td>
                      {formatTimeRange(reservation.startsAt, reservation.endsAt)}
                    </td>
                    <td>{durationLabel(reservation.durationMinutes)}</td>
                    <td className="booking-source-cell">
                      <span
                        className={cn(
                          "booking-source-badge",
                          `source-${bookingHistorySource(reservation)}`,
                        )}
                      >
                        {bookingHistorySourceLabel(reservation)}
                      </span>
                      <BookingOriginNotes reservation={reservation} />
                      <LegacyRexVipSelection reservation={reservation} />
                    </td>
                    <td>{reservation.paymentStatus.replace(/_/g, " ")}</td>
                    <td>{statusLabel(reservation.status)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {!loading &&
        (dateBasis === "reservation" || createdLayout === "days") && (
        <div className="booking-day-list">
          {dayGroups.map((group) => {
            const expanded = visibleExpandedDays.has(group.date);
            const rooms = roomGroupsForReservations(group.reservations);
            const totalGuests = group.reservations.reduce(
              (sum, reservation) => sum + reservation.partySize,
              0,
            );
            const paidCount = group.reservations.filter((reservation) =>
              isHistoricalBooking(reservation),
            ).length;
            const unpaidCount = group.reservations.length - paidCount;
            const karaokeCount = group.reservations.filter(
              (reservation) => reservation.bookingType === "karaoke",
            ).length;
            const vipCount = group.reservations.length - karaokeCount;
            const empty = group.reservations.length === 0;
            const detailsId = `booking-day-${group.date}`;
            const recordLabel = dateBasis === "created" ? "booking" : "reservation";

            return (
              <article
                key={group.date}
                className={cn("booking-day-item", empty && "empty")}
              >
                <button
                  type="button"
                  className="booking-day-row"
                  aria-expanded={expanded}
                  aria-controls={detailsId}
                  onClick={() => toggleDay(group.date)}
                >
                  <span className="booking-day-date">
                    <strong>{format(parseISO(group.date), "EEEE")}</strong>
                    <small>{format(parseISO(group.date), "MMMM d, yyyy")}</small>
                  </span>
                  <span className="booking-day-summary">
                    <strong>
                      {group.reservations.length}{" "}
                      {group.reservations.length === 1
                        ? recordLabel
                        : `${recordLabel}s`}
                    </strong>
                    <small>
                      {empty
                        ? "Nothing recorded"
                        : `${rooms.length} ${rooms.length === 1 ? "space" : "spaces"} · ${totalGuests} guests`}
                    </small>
                  </span>
                  <span className="booking-day-breakdown">
                    {dateBasis === "created"
                      ? empty
                        ? "No activity"
                        : `${paidCount} paid · ${unpaidCount} unpaid / cancelled`
                      : empty
                        ? "No reservations"
                        : `${karaokeCount} karaoke · ${vipCount} VIP`}
                  </span>
                  <ChevronDown
                    size={20}
                    className={cn("booking-room-chevron", expanded && "open")}
                    aria-hidden
                  />
                </button>

                {expanded && (
                  <div id={detailsId} className="booking-day-details">
                    <BookingRoomList
                      day={group.date}
                      dateBasis={dateBasis}
                      reservations={group.reservations}
                      selectedId={selectedId}
                      expandedRooms={visibleExpandedRooms}
                      onToggleRoom={toggleRoom}
                      onSelect={onSelect}
                    />
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
