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
import { VENUE_TIMEZONE } from "@/lib/venue-time";

type Props = {
  selectedId: string | null;
  onSelect: (reservation: Reservation) => void;
};

type RangeMode = "week" | "custom";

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

export function BookingHistory({ selectedId, onSelect }: Props) {
  const [anchor, setAnchor] = useState(() => new Date());
  const [mode, setMode] = useState<RangeMode>("week");
  const [dateBasis, setDateBasis] =
    useState<BookingHistoryDateBasis>("created");
  const [historyView, setHistoryView] =
    useState<BookingHistoryView>("bookings");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [latestReservation, setLatestReservation] =
    useState<Reservation | null>(null);
  const [expandedRooms, setExpandedRooms] = useState<Set<string>>(
    () => new Set(),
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

  const roomGroups = useMemo(() => {
    const byRoom = new Map<
      string,
      {
        resourceCode: string;
        resourceName: string;
        bookingType: Reservation["bookingType"];
        reservations: Reservation[];
      }
    >();

    for (const reservation of filtered) {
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
        reservations: group.reservations.sort((a, b) =>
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
  }, [filtered]);

  const selectedRoomCode = useMemo(() => {
    if (!selectedId) return null;
    return (
      roomGroups.find((group) =>
        group.reservations.some((reservation) => reservation.id === selectedId),
      )?.resourceCode ?? null
    );
  }, [roomGroups, selectedId]);

  const visibleExpandedRooms = useMemo(() => {
    const next = new Set(expandedRooms);
    if (selectedRoomCode) next.add(selectedRoomCode);
    return next;
  }, [expandedRooms, selectedRoomCode]);

  function toggleRoom(resourceCode: string) {
    setExpandedRooms((current) => {
      const next = new Set(current);
      if (next.has(resourceCode)) {
        next.delete(resourceCode);
      } else {
        next.add(resourceCode);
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

      {!loading && dateBasis === "created" && (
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

      {!loading && dateBasis === "reservation" && (
        <div className="booking-room-list">
          {roomGroups.length === 0 ? (
            <p className="booking-history-empty">No bookings in this range</p>
          ) : (
            roomGroups.map((group) => {
              const expanded = visibleExpandedRooms.has(group.resourceCode);
              const first = group.reservations[0];
              const last = group.reservations[group.reservations.length - 1];

              return (
                <article key={group.resourceCode} className="booking-room-item">
                  <button
                    type="button"
                    className="booking-room-row"
                    aria-expanded={expanded}
                    aria-controls={`room-bookings-${group.resourceCode}`}
                    onClick={() => toggleRoom(group.resourceCode)}
                  >
                    <span className="booking-room-name">
                      {group.resourceName}
                    </span>
                    <span className="booking-room-summary">
                      {group.reservations.length}{" "}
                      {group.reservations.length === 1
                        ? "reservation"
                        : "reservations"}{" "}
                      · {group.totalGuests} guests ·{" "}
                      {group.bookingType === "vip" ? "VIP" : "Karaoke"}
                    </span>
                    <span className="booking-room-window">
                      {first && last
                        ? `${format(parseISO(first.startsAt), "MMM d")} - ${format(parseISO(last.startsAt), "MMM d")}`
                        : ""}
                    </span>
                    <ChevronDown
                      size={18}
                      className={cn("booking-room-chevron", expanded && "open")}
                      aria-hidden
                    />
                  </button>

                  {expanded && (
                    <div
                      id={`room-bookings-${group.resourceCode}`}
                      className="booking-room-details"
                    >
                      <table className="booking-room-table">
                        <thead>
                          <tr>
                            <th>Date</th>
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
                                    <LegacyRexVipSelection
                                      reservation={reservation}
                                    />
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
                              <td>
                                {reservation.paymentStatus.replace(/_/g, " ")}
                              </td>
                              <td>{statusLabel(reservation.status)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      )}
    </section>
  );
}
