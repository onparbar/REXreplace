import { addMinutes, differenceInMinutes, parseISO } from "date-fns";

export function generateConfirmationCode(resourceCode: string): string {
  const n = Math.floor(1000000 + Math.random() * 9000000);
  return `${resourceCode}-${n}`;
}

/** Singa Karaoke Box iPad PIN length (from admin.singa.com → Codes). */
export const SINGA_CODE_LENGTH = 4;

export const SINGA_ADMIN_URL = "https://admin.singa.com/";

export const SINGA_EARLY_CHECKIN_MINUTES = 5;
export const SINGA_SESSION_BUFFER_MINUTES = 1;

/**
 * Singa session codes are created in Singa Admin, not by this app.
 * Returns uppercase 4-character code or null if invalid.
 */
export function normalizeSingaCode(raw: string): string | null {
  const code = raw.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  if (code.length !== SINGA_CODE_LENGTH) return null;
  return code;
}

/** Minutes left until the booked room must stop. */
export function singaRemainingMinutes(
  endsAt: string,
  now = new Date(),
): number {
  const remaining = differenceInMinutes(parseISO(endsAt), now);
  return Math.max(0, Math.min(480, remaining));
}

export function singaEarliestCheckInAt(startsAt: string): Date {
  return addMinutes(parseISO(startsAt), -SINGA_EARLY_CHECKIN_MINUTES);
}

export function canStartSingaAt(
  startsAt: string,
  now = new Date(),
): boolean {
  return now >= singaEarliestCheckInAt(startsAt);
}

/** Whole Singa minutes needed to reach the scheduled end (max 8 h). */
export function singaDurationFromReservation(
  startsAt: string,
  endsAt: string,
  now = new Date(),
): number {
  const end = parseISO(endsAt);
  const earliestStart = singaEarliestCheckInAt(startsAt);
  const effectiveStart = now < earliestStart ? earliestStart : now;
  const remaining = Math.ceil(
    (end.getTime() - effectiveStart.getTime()) / 60_000,
  );
  return Math.max(0, Math.min(480, remaining));
}
