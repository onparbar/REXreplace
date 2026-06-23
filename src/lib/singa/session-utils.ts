import { differenceInMinutes, parseISO } from "date-fns";
import type { SingaSession } from "@/lib/types/reservation";

export function sessionRemainingSeconds(
  expiresAt: string,
  now = new Date(),
): number {
  return Math.max(0, differenceInMinutes(parseISO(expiresAt), now) * 60);
}

export function isSessionLive(session: SingaSession, now = new Date()): boolean {
  return (
    session.sessionCode !== "ENDED" &&
    parseISO(session.expiresAt).getTime() > now.getTime()
  );
}
