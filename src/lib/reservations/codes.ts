import { differenceInMinutes, parseISO } from "date-fns";

export function generateConfirmationCode(resourceCode: string): string {
  const n = Math.floor(1000000 + Math.random() * 9000000);
  return `${resourceCode}-${n}`;
}

/** Singa Karaoke Box iPad PIN length (from admin.singa.com → Codes). */
export const SINGA_CODE_LENGTH = 4;

export const SINGA_ADMIN_URL = "https://admin.singa.com/";

/**
 * Singa session codes are created in Singa Admin, not by this app.
 * Returns uppercase 4-character code or null if invalid.
 */
export function normalizeSingaCode(raw: string): string | null {
  const code = raw.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  if (code.length !== SINGA_CODE_LENGTH) return null;
  return code;
}

/** Minutes left until booking ends (for late check-in Singa codes). */
export function singaRemainingMinutes(
  endsAt: string,
  now = new Date(),
): number {
  const remaining = differenceInMinutes(parseISO(endsAt), now);
  return Math.max(0, Math.min(480, remaining));
}

/** Match reservation length to Singa activation (min 30 min, max 8 h). */
export function singaDurationFromReservation(
  startsAt: string,
  endsAt: string,
  now = new Date(),
): number {
  const booked = differenceInMinutes(parseISO(endsAt), parseISO(startsAt));
  const remaining = singaRemainingMinutes(endsAt, now);
  const minutes = remaining > 0 ? remaining : Math.max(30, booked);
  return Math.min(480, minutes);
}
