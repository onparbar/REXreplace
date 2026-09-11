const STAFF_ENTRY_MARKER = "[staff-entry] ";

export function staffBookingNote(
  baseNote: string,
  employeeName?: string | null,
): string {
  const normalizedName = employeeName?.trim().replace(/\s+/g, " ") ?? "";
  return normalizedName
    ? `${baseNote}\n${STAFF_ENTRY_MARKER}${normalizedName}`
    : baseNote;
}

export function staffEmployeeNameFromNote(
  notes: string | null | undefined,
): string | null {
  if (!notes) return null;
  const line = notes
    .split(/\r?\n/)
    .find((value) => value.startsWith(STAFF_ENTRY_MARKER));
  if (!line) return null;

  const name = line.slice(STAFF_ENTRY_MARKER.length).trim();
  return name.length >= 2 && name.length <= 100 ? name : null;
}
