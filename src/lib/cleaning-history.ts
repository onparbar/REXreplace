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
    withinTwentyMinutes: entries.filter((entry) => cleaningElapsedSeconds(entry) <= 1200).length,
  };
}

export function cleaningEmployeeSummaries(entries: CleaningLogEntry[]) {
  const groups = new Map<string, CleaningLogEntry[]>();
  for (const entry of entries) groups.set(entry.employeeName, [...(groups.get(entry.employeeName) ?? []), entry]);
  return [...groups].map(([name, rows]) => ({ name, ...cleaningSummary(rows) })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
