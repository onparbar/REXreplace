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
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  formatTimeRange,
  statusLabel,
} from "@/lib/format";
import type { Reservation } from "@/lib/types/reservation";
import { vipAddonShortLabel } from "@/lib/vip-addons";
import { cn } from "@/lib/utils";

type Props = {
  selectedId: string | null;
  onSelect: (reservation: Reservation) => void;
};

type RangeMode = "week" | "custom";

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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<"all" | "karaoke" | "vip">("all");
  const [addonFilter, setAddonFilter] = useState<
    "all" | "drink_card" | "mini_golf_tokens"
  >("all");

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

  const filtered = useMemo(() => {
    return reservations.filter((r) => {
      if (typeFilter !== "all" && r.bookingType !== typeFilter) return false;
      if (addonFilter !== "all" && r.vipAddon !== addonFilter) return false;
      return true;
    });
  }, [reservations, typeFilter, addonFilter]);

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
            <label>
              From
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
              />
            </label>
            <label>
              To
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
              />
            </label>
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
        </div>
      </div>

      {error && <p className="form-error">{error}</p>}
      {loading && <p className="section-note">Loading bookings…</p>}

      {!loading && (
        <div className="booking-history-table-wrap">
          <table className="booking-history-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Time</th>
                <th>Room</th>
                <th>Guest</th>
                <th>Type</th>
                <th>VIP add-on</th>
                <th>Payment</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="booking-history-empty">
                    No bookings in this range
                  </td>
                </tr>
              ) : (
                filtered.map((r) => (
                  <tr
                    key={r.id}
                    className={cn(selectedId === r.id && "selected")}
                    onClick={() => onSelect(r)}
                  >
                    <td>{format(parseISO(r.startsAt), "EEE MMM d")}</td>
                    <td>{formatTimeRange(r.startsAt, r.endsAt)}</td>
                    <td>{r.resourceName}</td>
                    <td>{r.guestName}</td>
                    <td>{r.bookingType === "vip" ? "VIP" : "Karaoke"}</td>
                    <td>
                      {r.bookingType === "vip" ? (
                        r.vipAddon ? (
                          <span className="addon-badge">
                            {vipAddonShortLabel(r.vipAddon)}
                          </span>
                        ) : (
                          <span className="addon-badge muted">
                            {r.vipBookingKind === "event" ? "Event" : "—"}
                          </span>
                        )
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>{r.paymentStatus.replace(/_/g, " ")}</td>
                    <td>{statusLabel(r.status)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
