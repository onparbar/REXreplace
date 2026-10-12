"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  Download,
} from "lucide-react";
import { StaffReservationSearch } from "@/components/dashboard/StaffReservationSearch";
import { BrandedCalendar } from "@/components/ui/BrandedCalendar";
import { RESOURCES } from "@/lib/constants";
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
  buildHistoryPerformanceMetrics,
  filterHistoricalRollupReservations,
  filterSalesHistoryReservations,
  groupReservationsByHistoryWeekday,
  historyDateForReservation,
  historyWeekdayForDate,
  isHistoricalBooking,
  isLegacyRexVipBooking,
  legacyRexVipSelectionLabel,
  sortReservationsForHistory,
  type BookingHistoryDateBasis,
  type HistoryPerformanceMetric,
} from "@/lib/reservations/history";
import {
  bookingHistoryCsvFilename,
  buildBookingHistoryCsv,
} from "@/lib/reservations/history-csv";
import { MIN_STAFF_SEARCH_LENGTH } from "@/lib/reservations/staff-search";
import { isRexHistoryReservation, type BookingHistoryReservation as Reservation } from "@/lib/types/booking-history";
import { vipAddonShortLabel } from "@/lib/vip-addons";
import { cn } from "@/lib/utils";
import { formatVenueTime, todayInVenue, VENUE_TIMEZONE } from "@/lib/venue-time";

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

function durationLabel(minutes: number | null): string {
  if (minutes === null) return "Not recorded";
  const hours = minutes / 60;
  return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} hr`;
}

function historyTimeLabel(reservation: Reservation): string {
  return reservation.endsAt
    ? formatTimeRange(reservation.startsAt, reservation.endsAt)
    : `${formatVenueTime(reservation.startsAt)} (end not recorded)`;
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

function roomExpansionKey(groupKey: string, resourceCode: string): string {
  return `${groupKey}:${resourceCode}`;
}

type BookingRoomListProps = {
  groupKey: string;
  dateBasis: BookingHistoryDateBasis;
  reservations: Reservation[];
  selectedId: string | null;
  expandedRooms: Set<string>;
  onToggleRoom: (roomKey: string) => void;
  onSelect: (reservation: Reservation) => void;
};

function BookingRoomList({
  groupKey,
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
        const roomKey = roomExpansionKey(groupKey, group.resourceCode);
        const expanded = expandedRooms.has(roomKey);
        const historyDates = [
          ...new Set(
            group.reservations.map((reservation) =>
              historyDateForReservation(reservation, dateBasis),
            ),
          ),
        ].sort();
        const firstHistoryDate = historyDates[0];
        const lastHistoryDate = historyDates[historyDates.length - 1];
        const roomWindow =
          firstHistoryDate === lastHistoryDate
            ? firstHistoryDate
              ? format(parseISO(firstHistoryDate), "MMM d")
              : ""
            : `${format(parseISO(firstHistoryDate), "MMM d")} - ${format(parseISO(lastHistoryDate), "MMM d")}`;
        const detailsId = `room-bookings-${groupKey}-${group.resourceCode}`;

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
                      <th>Booked on</th>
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
                        <td className="booking-created-at" data-label="Booked on">
                          <strong>
                            {bookedDateFormatter.format(parseISO(reservation.createdAt))}
                          </strong>
                          <span>
                            {bookedTimeFormatter.format(parseISO(reservation.createdAt))}
                          </span>
                        </td>
                        <td data-label="Reservation for">
                          {bookedDateFormatter.format(parseISO(reservation.startsAt))}
                        </td>
                        <td data-label="Time">
                          {historyTimeLabel(reservation)}
                        </td>
                        <td data-label="Guest">{reservation.guestName}</td>
                        <td data-label="Type">
                          {reservation.bookingType === "vip"
                            ? "VIP"
                            : "Karaoke"}
                        </td>
                        <td className="booking-source-cell" data-label="Source">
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
                        <td data-label="VIP add-on">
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
                        <td data-label="Payment">{isRexHistoryReservation(reservation) ? "REX reported paid" : reservation.paymentStatus.replace(/_/g, " ")}</td>
                        <td data-label="Status">{statusLabel(reservation.status)}</td>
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

function performanceComparisonLabel(
  metric: HistoryPerformanceMetric,
): string {
  if (metric.comparisonPercent === null) return "Only activity in this range";
  const rounded = Math.round(Math.abs(metric.comparisonPercent));
  if (rounded === 0) return "Even with the rest";
  return `${rounded}% ${metric.comparisonPercent > 0 ? "above" : "below"} the rest`;
}

function performanceHoursLabel(hours: number): string {
  const rounded = Math.round(hours * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} hr`;
}

function weekdayOccurrencesLabel(label: string, dates: string[]): string {
  if (dates.length === 0) return "Outside selected range";
  if (dates.length === 1) return format(parseISO(dates[0]), "MMMM d, yyyy");
  return `${dates.length} ${label}s · ${format(parseISO(dates[0]), "MMM d")} - ${format(parseISO(dates[dates.length - 1]), "MMM d")}`;
}

type PerformanceListProps = {
  metrics: HistoryPerformanceMetric[];
  emptyMessage: string;
  recordLabel: "booking" | "reservation";
};

function PerformanceList({
  metrics,
  emptyMessage,
  recordLabel,
}: PerformanceListProps) {
  const maxRate = Math.max(...metrics.map((metric) => metric.rate), 0);
  const hasActivity = metrics.some((metric) => metric.count > 0);

  if (!hasActivity) {
    return <p className="booking-insight-empty">{emptyMessage}</p>;
  }

  return (
    <div className="booking-performance-list">
      {metrics.map((metric) => {
        const width = maxRate > 0 ? (metric.rate / maxRate) * 100 : 0;
        return (
          <div key={metric.key} className="booking-performance-row">
            <div className="booking-performance-label">
              <strong>{metric.label}</strong>
              <small>
                {metric.count}{" "}
                {metric.count === 1 ? recordLabel : `${recordLabel}s`} ·{" "}
                {metric.missingDurationCount === metric.count && metric.count > 0
                  ? "Hours not recorded"
                  : `${performanceHoursLabel(metric.hours)}${metric.missingDurationCount ? " recorded" : ""}`} ·{" "}
                {formatMoney(metric.revenueCents)}
                {Boolean(metric.missingDurationCount) && metric.missingDurationCount !== metric.count && (
                  <> · {metric.missingDurationCount} unknown lengths</>
                )}
              </small>
            </div>
            <div className="booking-performance-track" aria-hidden>
              <span style={{ width: `${width}%` }} />
            </div>
            <div className="booking-performance-comparison">
              <strong>{Math.round(metric.sharePercent)}% of total</strong>
              <small>{performanceComparisonLabel(metric)}</small>
            </div>
          </div>
        );
      })}
    </div>
  );
}

type BookingHistoryInsightsProps = {
  dateBasis: BookingHistoryDateBasis;
  weekdayMetrics: HistoryPerformanceMetric[];
  roomMetrics: HistoryPerformanceMetric[];
};

function BookingHistoryInsights({
  dateBasis,
  weekdayMetrics,
  roomMetrics,
}: BookingHistoryInsightsProps) {
  const weekdayLeader = [...weekdayMetrics]
    .filter((metric) => metric.opportunities > 0)
    .sort((a, b) => b.rate - a.rate || b.count - a.count)[0];
  const roomLeader = [...roomMetrics].sort(
    (a, b) => b.count - a.count || b.revenueCents - a.revenueCents,
  )[0];
  const basisLabel =
    dateBasis === "created" ? "booking creation date" : "reservation date";
  const recordLabel = dateBasis === "created" ? "booking" : "reservation";

  return (
    <section className="booking-history-insights" aria-label="Range performance">
      <header className="booking-history-insights-header">
        <div>
          <span>Selected range</span>
          <h3>Performance snapshot</h3>
        </div>
        <p>
          Grouped by {basisLabel}. Weekday comparisons use records per occurrence
          so partial weeks stay fair; recorded revenue is shown for context.
        </p>
      </header>

      <div className="booking-history-insights-grid">
        <div className="booking-insight-group">
          <div className="booking-insight-heading">
            <h4>Weekday performance</h4>
            {weekdayLeader && weekdayLeader.count > 0 && (
              <p>
                <strong>{weekdayLeader.label}</strong> leads at{" "}
                {weekdayLeader.rate.toFixed(1)} {recordLabel}s per occurrence.
              </p>
            )}
          </div>
          <PerformanceList
            metrics={weekdayMetrics}
            emptyMessage="No weekday activity in this range."
            recordLabel={recordLabel}
          />
        </div>

        <div className="booking-insight-group">
          <div className="booking-insight-heading">
            <h4>Room and VIP performance</h4>
            {roomLeader && roomLeader.count > 0 && (
              <p>
                <strong>{roomLeader.label}</strong> leads with {roomLeader.count}{" "}
                {roomLeader.count === 1 ? recordLabel : `${recordLabel}s`}.
              </p>
            )}
          </div>
          <PerformanceList
            metrics={roomMetrics}
            emptyMessage="No room activity in this range."
            recordLabel={recordLabel}
          />
        </div>
      </div>
    </section>
  );
}

export function BookingHistory({ selectedId, onSelect }: Props) {
  const [anchor, setAnchor] = useState(() => new Date());
  const [mode, setMode] = useState<RangeMode>("week");
  const [dateBasis, setDateBasis] =
    useState<BookingHistoryDateBasis>("created");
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
    () => new Set([historyWeekdayForDate(todayInVenue()).key]),
  );
  const [loading, setLoading] = useState(true);
  const [showMobileInsights, setShowMobileInsights] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const historyRequest = useRef(0);
  const [typeFilter, setTypeFilter] = useState<"all" | "karaoke" | "vip">("all");
  const [sourceFilter, setSourceFilter] = useState<"all" | "platform" | "rex">("all");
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
    const requestId = ++historyRequest.current;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/booking-history?from=${fromIso}&to=${toIso}&dateBasis=${dateBasis}`,
        { cache: "no-store" },
      );
      const body = (await res.json()) as {
        reservations?: Reservation[];
        latestReservation?: Reservation | null;
        error?: string;
      };
      if (!res.ok) throw new Error(body.error ?? "Failed to load");
      if (requestId !== historyRequest.current) return;
      setReservations(body.reservations ?? []);
      setLatestReservation(body.latestReservation ?? null);
    } catch (e) {
      if (requestId !== historyRequest.current) return;
      setError(e instanceof Error ? e.message : "Failed to load");
    }
    if (requestId === historyRequest.current) setLoading(false);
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
          `/api/booking-history?pastSearch=${encodeURIComponent(normalizedPastSearch)}`,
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
    return filterSalesHistoryReservations(results, true).filter((reservation) => {
      const source = bookingHistorySource(reservation);
      if (sourceFilter === "rex" && source !== "rex") return false;
      if (sourceFilter === "platform" && source === "rex") return false;
      if (typeFilter !== "all" && reservation.bookingType !== typeFilter) {
        return false;
      }
      return true;
    });
  }, [currentPastSearch, pastSearchState.reservations, sourceFilter, typeFilter]);
  const pastSearchLoading =
    normalizedPastSearch.length >= MIN_STAFF_SEARCH_LENGTH &&
    (!currentPastSearch || pastSearchState.loading);

  const filtered = useMemo(() => {
    return filterSalesHistoryReservations(reservations, true).filter((r) => {
      const source = bookingHistorySource(r);
      if (sourceFilter === "rex" && source !== "rex") return false;
      if (sourceFilter === "platform" && source === "rex") return false;
      if (typeFilter !== "all" && r.bookingType !== typeFilter) return false;
      return true;
    });
  }, [reservations, sourceFilter, typeFilter]);

  const bookingActivity = useMemo(
    () => sortReservationsForHistory(filtered, "created"),
    [filtered],
  );

  const rollupReservations = useMemo(
    () => filterHistoricalRollupReservations(filtered),
    [filtered],
  );

  const excludedStaffVipCount =
    filtered.length - rollupReservations.length;

  const weekdayGroups = useMemo(
    () =>
      groupReservationsByHistoryWeekday(
        rollupReservations,
        fromIso,
        toIso,
        dateBasis,
      ),
    [dateBasis, fromIso, rollupReservations, toIso],
  );

  const weekdayMetrics = useMemo(
    () =>
      buildHistoryPerformanceMetrics(
        weekdayGroups.map((group) => ({
          key: group.key,
          label: group.label,
          count: group.reservations.length,
          opportunities: group.dates.length,
          hours: group.reservations.reduce(
            (sum, reservation) => sum + (reservation.durationMinutes ?? 0) / 60,
            0,
          ),
          missingDurationCount: group.reservations.filter((reservation) => reservation.durationMinutes === null).length,
          revenueCents: group.reservations.reduce(
            (sum, reservation) =>
              sum + (isHistoricalBooking(reservation) ? reservation.priceCents : 0),
            0,
          ),
        })),
      ).filter((metric) => metric.opportunities > 0),
    [weekdayGroups],
  );

  const roomMetrics = useMemo(() => {
    const rooms = new Map(
      RESOURCES.filter(
        (resource) =>
          typeFilter === "all" || resource.bookingType === typeFilter,
      ).map((resource) => [
        resource.code,
        { key: resource.code, label: resource.name },
      ]),
    );

    for (const reservation of rollupReservations) {
      if (!rooms.has(reservation.resourceCode)) {
        rooms.set(reservation.resourceCode, {
          key: reservation.resourceCode,
          label: reservation.resourceName,
        });
      }
    }

    return buildHistoryPerformanceMetrics(
      [...rooms.values()].map((room) => {
        const roomReservations = rollupReservations.filter(
          (reservation) => reservation.resourceCode === room.key,
        );
        return {
          ...room,
          count: roomReservations.length,
          opportunities: 1,
          hours: roomReservations.reduce(
            (sum, reservation) => sum + (reservation.durationMinutes ?? 0) / 60,
            0,
          ),
          missingDurationCount: roomReservations.filter((reservation) => reservation.durationMinutes === null).length,
          revenueCents: roomReservations.reduce(
            (sum, reservation) =>
              sum + (isHistoricalBooking(reservation) ? reservation.priceCents : 0),
            0,
          ),
        };
      }),
    ).sort(
      (a, b) =>
        b.count - a.count ||
        b.revenueCents - a.revenueCents ||
        a.label.localeCompare(b.label),
    );
  }, [rollupReservations, typeFilter]);

  const activityCounts = useMemo(() => {
    const counts = {
      gotab: 0,
      staff: 0,
      rex: 0,
    };
    for (const reservation of filtered) {
      const source = bookingHistorySource(reservation);
      if (source === "gotab" || source === "staff" || source === "rex") counts[source] += 1;
    }
    return counts;
  }, [filtered]);

  const selectedLocation = useMemo(() => {
    if (!selectedId) return null;
    for (const group of weekdayGroups) {
      const reservation = group.reservations.find(
        (candidate) => candidate.id === selectedId,
      );
      if (reservation) {
        return {
          day: group.key,
          roomKey: roomExpansionKey(group.key, reservation.resourceCode),
        };
      }
    }
    return null;
  }, [selectedId, weekdayGroups]);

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

  function downloadHistoryCsv() {
    const csv = buildBookingHistoryCsv(filtered, {
      basis: dateBasis,
      from: fromIso,
      to: toIso,
    });
    const blob = new Blob(["\uFEFF", csv], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = bookingHistoryCsvFilename(dateBasis, fromIso, toIso);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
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
              {historyTimeLabel(latestReservation)}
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
            <select
              value={sourceFilter}
              onChange={(event) => setSourceFilter(event.target.value as typeof sourceFilter)}
              aria-label="Booking source"
            >
              <option value="all">All booking sources</option>
              <option value="platform">GoTab / staff</option>
              <option value="rex">REX imports</option>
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

          <button
            type="button"
            className="btn secondary booking-history-export"
            onClick={downloadHistoryCsv}
            disabled={loading}
            title="Exports bookings for the current date basis, range, and source filters"
          >
            <Download size={16} aria-hidden />
            {dateBasis === "created"
              ? "Download date-booked CSV"
              : "Download reservation-date CSV"}
          </button>

          <div
            className="booking-history-source-summary"
            aria-label="Booking activity sources"
          >
            <span><strong>{activityCounts.gotab}</strong> GoTab paid</span>
            <span><strong>{activityCounts.staff}</strong> Staff entered</span>
            <span><strong>{activityCounts.rex}</strong> REX imports</span>
          </div>
        </div>
      </div>

      {error && <p className="form-error">{error}</p>}
      {loading && <p className="section-note">Loading bookings…</p>}
      {!loading && activityCounts.rex > 0 && (
        <p className="booking-history-rollup-note">
          REX totals use recorded payments, not new GoTab verification. Unpaid,
          cancelled, refunded, and outstanding-balance records are excluded.
          Unrecorded lengths are excluded from hour totals.
        </p>
      )}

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
                    <td className="booking-created-at" data-label="Booked on">
                      <strong>
                        {bookedDateFormatter.format(parseISO(reservation.createdAt))}
                      </strong>
                      <span>
                        {bookedTimeFormatter.format(parseISO(reservation.createdAt))}
                      </span>
                    </td>
                    <td data-label="Guest">{reservation.guestName}</td>
                    <td data-label="Room">{reservation.resourceName}</td>
                    <td data-label="Reservation for">
                      {bookedDateFormatter.format(parseISO(reservation.startsAt))}
                    </td>
                    <td data-label="Time">
                      {historyTimeLabel(reservation)}
                    </td>
                    <td data-label="Length">{durationLabel(reservation.durationMinutes)}</td>
                    <td className="booking-source-cell" data-label="Source">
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
                    <td data-label="Status">{statusLabel(reservation.status)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {!loading &&
        (dateBasis === "reservation" || createdLayout === "days") &&
        excludedStaffVipCount > 0 && (
          <p className="booking-history-rollup-note">
            {excludedStaffVipCount} staff-added VIP section
            {excludedStaffVipCount === 1 ? " is" : "s are"} excluded from
            grouped totals. The full records remain in Activity details and CSV
            exports.
          </p>
        )}

      {!loading &&
        (dateBasis === "reservation" || createdLayout === "days") && (
        <div className="booking-day-list">
          {weekdayGroups.map((group) => {
            const expanded = visibleExpandedDays.has(group.key);
            const rooms = roomGroupsForReservations(group.reservations);
            const totalGuests = group.reservations.reduce(
              (sum, reservation) => sum + reservation.partySize,
              0,
            );
            const gotabCount = group.reservations.filter(
              (reservation) => bookingHistorySource(reservation) === "gotab",
            ).length;
            const staffCount = group.reservations.filter(
              (reservation) => bookingHistorySource(reservation) === "staff",
            ).length;
            const rexCount = group.reservations.filter(
              (reservation) => bookingHistorySource(reservation) === "rex",
            ).length;
            const karaokeCount = group.reservations.filter(
              (reservation) => reservation.bookingType === "karaoke",
            ).length;
            const vipCount = group.reservations.length - karaokeCount;
            const empty = group.reservations.length === 0;
            const detailsId = `booking-weekday-${group.key}`;
            const recordLabel = dateBasis === "created" ? "booking" : "reservation";

            return (
              <article
                key={group.key}
                className={cn("booking-day-item", empty && "empty")}
              >
                <button
                  type="button"
                  className="booking-day-row"
                  aria-expanded={expanded}
                  aria-controls={detailsId}
                  onClick={() => toggleDay(group.key)}
                >
                  <span className="booking-day-date">
                    <strong>{group.label}</strong>
                    <small>{weekdayOccurrencesLabel(group.label, group.dates)}</small>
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
                        : `${gotabCount} GoTab paid · ${staffCount} staff entered${rexCount ? ` · ${rexCount} REX` : ""}`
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
                      groupKey={group.key}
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

      {!loading && (
        <div className={cn("staff-history-insights-wrap", showMobileInsights && "mobile-insights-open")}>
        <button type="button" className="staff-mobile-insights-toggle" aria-expanded={showMobileInsights} aria-controls="staff-history-performance" onClick={() => setShowMobileInsights((current) => !current)}>Performance snapshot <ChevronDown size={18} /></button>
        <div id="staff-history-performance">
        <BookingHistoryInsights
          dateBasis={dateBasis}
          weekdayMetrics={weekdayMetrics}
          roomMetrics={roomMetrics}
        />
        </div>
        </div>
      )}
    </section>
  );
}
