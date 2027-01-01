import { VENUE_TIMEZONE } from "@/lib/venue-time";
import { ROOM_CLEANING_MINUTES } from "@/lib/room-cleaning-shared";

export type CleaningLogEntry = {
  id: string;
  resourceCode: string;
  employeeName: string;
  endedAt: string;
  guestReadyAt: string | null;
  cleanedAt: string;
};

export function cleaningElapsedSeconds(entry: CleaningLogEntry): number {
  return Math.max(0, (Date.parse(entry.cleanedAt) - Date.parse(entry.endedAt)) / 1000);
}

export function cleaningResponseSeconds(entry: CleaningLogEntry): number | null {
  return entry.guestReadyAt ? Math.max(0, (Date.parse(entry.cleanedAt) - Date.parse(entry.guestReadyAt)) / 1000) : null;
}

export function cleaningSummary(entries: CleaningLogEntry[]) {
  const responses = entries.map(cleaningResponseSeconds).filter((value): value is number => value !== null);
  return {
    count: entries.length,
    averageCleaningSeconds: entries.length ? entries.reduce((total, entry) => total + cleaningElapsedSeconds(entry), 0) / entries.length : null,
    averageResponseSeconds: responses.length ? responses.reduce((total, value) => total + value, 0) / responses.length : null,
    guestResponseCount: responses.length,
    withinBuffer: entries.filter((entry) => cleaningElapsedSeconds(entry) <= ROOM_CLEANING_MINUTES * 60).length,
  };
}

export function cleaningEmployeeSummaries(entries: CleaningLogEntry[]) {
  const groups = new Map<string, CleaningLogEntry[]>();
  for (const entry of entries) {
    let rows = groups.get(entry.employeeName);
    if (!rows) { rows = []; groups.set(entry.employeeName, rows); }
    rows.push(entry);
  }
  return [...groups].map(([name, rows]) => ({ name, ...cleaningSummary(rows) })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

const CLEANING_WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const weekdayFormatter = new Intl.DateTimeFormat("en-US", { timeZone: VENUE_TIMEZONE, weekday: "long" });

export function cleaningWeekdaySummaries(entries: CleaningLogEntry[]) {
  const groups = new Map(CLEANING_WEEKDAYS.map((day) => [day, [] as CleaningLogEntry[]]));
  for (const entry of entries) {
    const date = new Date(entry.cleanedAt);
    if (!Number.isNaN(date.getTime())) groups.get(weekdayFormatter.format(date))?.push(entry);
  }
  return CLEANING_WEEKDAYS.map((day) => {
    const rows = groups.get(day)!;
    return { day, ...cleaningSummary(rows), employees: cleaningEmployeeSummaries(rows) };
  });
}
