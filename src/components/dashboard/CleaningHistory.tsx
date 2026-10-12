"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { format, parseISO, subDays } from "date-fns";
import { RefreshCw } from "lucide-react";
import { BrandedCalendar } from "@/components/ui/BrandedCalendar";
import { resourceByCode } from "@/lib/constants";
import { cleaningEmployeeSummaries, cleaningElapsedSeconds, cleaningResponseSeconds, cleaningSummary, type CleaningLogEntry } from "@/lib/cleaning-history";
import { todayInVenue, VENUE_TIMEZONE } from "@/lib/venue-time";

function elapsed(seconds: number | null): string {
  if (seconds === null) return "—";
  const rounded = Math.round(seconds);
  return `${Math.floor(rounded / 60)}m ${String(rounded % 60).padStart(2, "0")}s`;
}
const timestamp = new Intl.DateTimeFormat("en-US", { timeZone: VENUE_TIMEZONE, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function CleaningHistory() {
  const today = todayInVenue();
  const [from, setFrom] = useState(() => format(subDays(parseISO(today), 29), "yyyy-MM-dd"));
  const [to, setTo] = useState(today);
  const [entries, setEntries] = useState<CleaningLogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [employee, setEmployee] = useState("");
  const requestVersion = useRef(0);
  const invalidateRequests = useCallback(() => { requestVersion.current++; }, []);
  const load = useCallback(async (signal?: AbortSignal) => {
    const version = ++requestVersion.current;
    setLoading(true); setError(null);
    try {
      const response = await fetch(`/api/cleaning-history?from=${from}&to=${to}`, { cache: "no-store", signal });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not load cleaning history");
      if (!signal?.aborted && version === requestVersion.current) setEntries(body.entries ?? []);
    } catch (failure) {
      if (!signal?.aborted && version === requestVersion.current) { setEntries([]); setError(failure instanceof Error ? failure.message : "Could not load cleaning history"); }
    } finally { if (!signal?.aborted && version === requestVersion.current) setLoading(false); }
  }, [from, to]);
  useEffect(() => {
    const controller = new AbortController();
    const initial = window.setTimeout(() => void load(controller.signal), 0);
    return () => { window.clearTimeout(initial); controller.abort(); invalidateRequests(); };
  }, [load, invalidateRequests]);
  const selected = useMemo(() => entries.filter((entry) => !employee || entry.employeeName === employee), [entries, employee]);
  const summary = cleaningSummary(selected);
  const employees = cleaningEmployeeSummaries(selected);
  const names = [...new Set(entries.map((entry) => entry.employeeName))].sort();
  return (
    <section className="staff-cleaning-history">
      <div className="cleaning-history-toolbar">
        <h2>Cleaning</h2>
        <BrandedCalendar date={from} onChange={setFrom} label="From" maxDate={to} />
        <BrandedCalendar date={to} onChange={setTo} label="To" minDate={from} />
        <label>Employee<select value={employee} onChange={(event) => setEmployee(event.target.value)}>
          <option value="">All employees</option>{names.map((name) => <option key={name}>{name}</option>)}
        </select></label>
        <button type="button" className="icon-btn" title="Refresh cleaning log" aria-label="Refresh cleaning log" disabled={loading} onClick={() => void load()}><RefreshCw size={18} /></button>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {loading ? <p role="status">Loading cleaning log...</p> : <>
        <dl className="cleaning-metrics">
          <div><dt>Recorded cleanings</dt><dd>{summary.count}</dd></div>
          <div><dt>Average end-to-cleaned</dt><dd>{elapsed(summary.averageCleaningSeconds)}</dd></div>
          <div><dt>Average guest-alert response</dt><dd>{elapsed(summary.averageResponseSeconds)}</dd><small>{summary.guestResponseCount} guest alerts</small></div>
          <div><dt>Cleaned within 20 minutes</dt><dd>{summary.count ? `${Math.round(summary.withinTwentyMinutes / summary.count * 100)}%` : "—"}</dd></div>
        </dl>
        <h3>Employee averages</h3>
        <div className="cleaning-table-scroll"><table className="cleaning-table">
          <thead><tr><th>Employee</th><th>Cleanings</th><th>End → cleaned</th><th>Guest alert → cleaned</th><th>Guest alerts</th><th>Within 20 min</th></tr></thead>
          <tbody>{employees.map((row) => <tr key={row.name}><th scope="row">{row.name}</th><td>{row.count}</td><td>{elapsed(row.averageCleaningSeconds)}</td><td>{elapsed(row.averageResponseSeconds)}</td><td>{row.guestResponseCount}</td><td>{row.withinTwentyMinutes} / {row.count}</td></tr>)}</tbody>
        </table></div>
        <h3>Completion log</h3>
        {!selected.length ? <p>No recorded cleanings in this date range.</p> : <div className="cleaning-table-scroll"><table className="cleaning-table">
          <thead><tr><th>Cleaned at</th><th>Room</th><th>Employee</th><th>Reservation ended</th><th>Guest alert</th><th>End → cleaned</th><th>Response</th></tr></thead>
          <tbody>{selected.map((entry) => <tr key={entry.id}><td>{timestamp.format(new Date(entry.cleanedAt))}</td><th scope="row">{resourceByCode(entry.resourceCode)?.name ?? entry.resourceCode}</th><td>{entry.employeeName}</td><td>{timestamp.format(new Date(entry.endedAt))}</td><td>{entry.guestReadyAt ? timestamp.format(new Date(entry.guestReadyAt)) : "—"}</td><td>{elapsed(cleaningElapsedSeconds(entry))}</td><td>{elapsed(cleaningResponseSeconds(entry))}</td></tr>)}</tbody>
        </table></div>}
      </>}
    </section>
  );
}
