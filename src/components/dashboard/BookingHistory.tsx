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
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { StaffReservationSearch } from "@/components/dashboard/StaffReservationSearch";
import { BrandedCalendar } from "@/components/ui/BrandedCalendar";
import {
  formatTimeRange,
  statusLabel,
} from "@/lib/format";
import { MIN_STAFF_SEARCH_LENGTH } from "@/lib/reservations/staff-search";
import type { Reservation } from "@/lib/types/reservation";
import { vipAddonShortLabel } from "@/lib/vip-addons";
import { cn } from "@/lib/utils";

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

export function BookingHistory({ selectedId, onSelect }: Props) {
  const [anchor, setAnchor] = useState(() => new Date());
  const [mode, setMode] = useState<RangeMode>("week");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [expandedRooms, setExpandedRooms] = useState<Set<string>>(
    () => new Set(),
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<"all" | "karaoke" | "vip">("all");
  const [addonFilter, setAddonFilter] = useState<
    "all" | "drink_card" | "mini_golf_tokens"
  >("all");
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
      const res = await fetch(`/api/reservations?from=${fromIso}&to=${toIso}`);
      const body = (await res.json()) as {
        reservations?: Reservation[];
        error?: string;
      };
      if (!res.ok) throw new Error(body.error ?? "Failed to load");
      setReservations(body.reservations ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    }
    setLoading(false);
  }, [fromIso, toIso]);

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
      if (addonFilter !== "all" && reservation.vipAddon !== addonFilter) {
        return false;
      }
      return true;
    });
  }, [addonFilter, currentPastSearch, pastSearchState.reservations, typeFilter]);
  const pastSearchLoading =
    normalizedPastSearch.length >= MIN_STAFF_SEARCH_LENGTH &&
    (!currentPastSearch || pastSearchState.loading);

  const filtered = useMemo(() => {
    return reservations.filter((r) => {
      if (typeFilter !== "all" && r.bookingType !== typeFilter) return false;
      if (addonFilter !== "all" && r.vipAddon !== addonFilter) return false;
      return true;
    });
  }, [reservations, typeFilter, addonFilter]);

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
      <div className="booking-history-toolbar">
        <div className="booking-history-range">
          <button
            type="button"
            className={cn("chip", mode === "week" && "active")}
            onClick={() => setMode("week")}
          >
            Calendar week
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
              {format(start, "EEEE, MMMM d")} – {format(end, "EEEE, MMMM d")}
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

        <div className="booking-history-filters">
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}
          >
            <option value="all">All types</option>
            <option value="karaoke">Karaoke</option>
            <option value="vip">VIP</option>
          </select>
          <select
            value={addonFilter}
            onChange={(e) =>
              setAddonFilter(e.target.value as typeof addonFilter)
            }
          >
            <option value="all">All VIP add-ons</option>
            <option value="drink_card">Drink card</option>
            <option value="mini_golf_tokens">Mini golf tokens</option>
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

      {error && <p className="form-error">{error}</p>}
      {loading && <p className="section-note">Loading bookings…</p>}

      {!loading && (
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
                              <td>
                                {reservation.bookingType === "vip" ? (
                                  reservation.vipAddon ? (
                                    <span className="addon-badge">
                                      {vipAddonShortLabel(reservation.vipAddon)}
                                    </span>
                                  ) : (
                                    <span className="addon-badge muted">
                                      {reservation.vipBookingKind === "event"
                                        ? "Event"
                                        : "—"}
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
