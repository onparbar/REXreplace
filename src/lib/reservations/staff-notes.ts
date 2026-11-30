export const MAX_STAFF_NOTES_LENGTH = 2000;

export function normalizeStaffNotes(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new Error("Notes must be text");
  if (value.length > MAX_STAFF_NOTES_LENGTH) {
    throw new Error(`Notes must be ${MAX_STAFF_NOTES_LENGTH} characters or fewer`);
  }
  return value.trim() || null;
}
