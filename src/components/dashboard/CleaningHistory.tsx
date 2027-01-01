"use client";

import { ROOM_CLEANING_MINUTES } from "@/lib/room-cleaning-shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { format, parseISO, subDays } from "date-fns";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { BrandedCalendar } from "@/components/ui/BrandedCalendar";
import { RESOURCES, resourceByCode } from "@/lib/constants";
import { cleaningEmployeeSummaries, cleaningElapsedSeconds, cleaningResponseSeconds, cleaningSummary, cleaningWeekdaySummaries, type CleaningLogEntry } from "@/lib/cleaning-history";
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
  const [room, setRoom] = useState("");
  const [pagination, setPagination] = useState({ key: "", page: 1 });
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
  const selected = useMemo(() => entries.filter((entry) => (!employee || entry.employeeName === employee) && (!room || entry.resourceCode === room)), [entries, employee, room]);
  const summary = useMemo(() => cleaningSummary(selected), [selected]);
  const employees = useMemo(() => cleaningEmployeeSummaries(selected), [selected]);
  const weekdays = useMemo(() => cleaningWeekdaySummaries(selected), [selected]);
  const filterKey = `${from}:${to}:${employee}:${room}`;
  const pages = Math.max(1, Math.ceil(selected.length / 50));
  const page = pagination.key === filterKey ? Math.min(pagination.page, pages) : 1;
  const visibleEntries = selected.slice((page - 1) * 50, page * 50);
  const names = [...new Set(entries.map((entry) => entry.employeeName))].sort();
  return (
    <section className="staff-cleaning-history">
      <div className="cleaning-history-toolbar">
        <h2>Cleaning</h2>
        <BrandedCalendar date={from} onChange={setFrom} label="From" maxDate={to} />
        <BrandedCalendar date={to} onChange={setTo} label="To" minDate={from} />
        <label>Room<select value={room} onChange={(event) => setRoom(event.target.value)}>
          <option value="">All karaoke rooms</option>{RESOURCES.filter((resource) => resource.bookingType === "karaoke").map((resource) => <option value={resource.code} key={resource.code}>{resource.name}</option>)}
        </select></label>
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
          <div><dt>Cleaned within {ROOM_CLEANING_MINUTES} minutes</dt><dd>{summary.count ? `${Math.round(summary.withinBuffer / summary.count * 100)}%` : "—"}</dd></div>
        </dl>
        <h3>Cleaning by weekday</h3>
        <div className="cleaning-table-scroll"><table className="cleaning-table">
          <thead><tr><th>Completion weekday</th><th>Cleanings</th><th>Average end-to-cleaned</th><th>Average guest response</th><th>Employees responsible</th></tr></thead>
          <tbody>{weekdays.map((row) => <tr key={row.day}>
            <th scope="row">{row.day}</th><td>{row.count}</td><td>{elapsed(row.averageCleaningSeconds)}</td><td>{elapsed(row.averageResponseSeconds)}</td>
            <td>{row.employees.length ? <details className="cleaning-weekday-employees"><summary>{row.employees.length} {row.employees.length === 1 ? "employee" : "employees"}</summary>
              <ul>{row.employees.map((person) => <li key={person.name}><strong>{person.name}</strong><span>{person.count} {person.count === 1 ? "cleaning" : "cleanings"} · {elapsed(person.averageCleaningSeconds)} average</span></li>)}</ul>
            </details> : "—"}</td>
          </tr>)}</tbody>
        </table></div>
        <h3>Employee averages</h3>
        <div className="cleaning-table-scroll"><table className="cleaning-table">
          <thead><tr><th>Employee</th><th>Cleanings</th><th>End → cleaned</th><th>Guest alert → cleaned</th><th>Guest alerts</th><th>Within {ROOM_CLEANING_MINUTES} min</th></tr></thead>
          <tbody>{employees.map((row) => <tr key={row.name}><th scope="row">{row.name}</th><td>{row.count}</td><td>{elapsed(row.averageCleaningSeconds)}</td><td>{elapsed(row.averageResponseSeconds)}</td><td>{row.guestResponseCount}</td><td>{row.withinBuffer} / {row.count}</td></tr>)}</tbody>
        </table></div>
        <h3>Completion log</h3>
        {!selected.length ? <p>No recorded cleanings in this date range.</p> : <div className="cleaning-table-scroll"><table className="cleaning-table">
          <thead><tr><th>Cleaned at</th><th>Room</th><th>Employee</th><th>Reservation ended</th><th>Guest alert</th><th>End → cleaned</th><th>Response</th></tr></thead>
          <tbody>{visibleEntries.map((entry) => <tr key={entry.id}><td>{timestamp.format(new Date(entry.cleanedAt))}</td><th scope="row">{resourceByCode(entry.resourceCode)?.name ?? entry.resourceCode}</th><td>{entry.employeeName}</td><td>{timestamp.format(new Date(entry.endedAt))}</td><td>{entry.guestReadyAt ? timestamp.format(new Date(entry.guestReadyAt)) : "—"}</td><td>{elapsed(cleaningElapsedSeconds(entry))}</td><td>{elapsed(cleaningResponseSeconds(entry))}</td></tr>)}</tbody>
        </table></div>}
        {selected.length > 50 && <nav className="cleaning-log-pagination" aria-label="Cleaning log pages">
          <span>{(page - 1) * 50 + 1}-{Math.min(page * 50, selected.length)} of {selected.length}</span>
          <button type="button" className="icon-btn" title="Previous log page" aria-label="Previous log page" disabled={page === 1} onClick={() => setPagination({ key: filterKey, page: page - 1 })}><ChevronLeft size={18} /></button>
          <span>Page {page} of {pages}</span>
          <button type="button" className="icon-btn" title="Next log page" aria-label="Next log page" disabled={page === pages} onClick={() => setPagination({ key: filterKey, page: page + 1 })}><ChevronRight size={18} /></button>
        </nav>}
      </>}
    </section>
  );
}
