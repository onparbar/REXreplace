import { addMinutes, differenceInMinutes, parseISO } from "date-fns";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { venueDayQueryBounds } from "@/lib/supabase/reservation-queries";
import {
  demoActivateSinga,
  demoEndSingaSession,
  demoGetReservation,
  demoListActiveRoomSessions,
  demoUpdateSingaSession,
  demoUpdateReservation,
} from "@/lib/reservations/demo-store";
import {
  singaDurationFromReservation,
  singaRemainingMinutes,
} from "@/lib/reservations/codes";
import { rowToSinga, rowToReservation, type ReservationRow, type SingaRow } from "@/lib/reservations/map";
import type { Reservation, SingaSession } from "@/lib/types/reservation";
import { createSingaCodes } from "./client";
import { isSingaConfigured } from "./config";
import { isSessionLive } from "./session-utils";
import { reservationDayInVenue } from "@/lib/venue-time";

export type RoomLiveSession = {
  resourceCode: string;
  resourceName: string;
  reservationId: string;
  guestName: string;
  sessionId: string;
  sessionCode: string;
  staffStarted: boolean;
  expiresAt: string;
  remainingSeconds: number;
};

export const STAFF_SESSION_CODE = "STAFF";
const ROOM_DECK_GUEST_PREFIX = "Room Deck - ";

export function isStaffControlledSingaSession(
  reservation: Pick<Reservation, "guestName">,
  session: Pick<SingaSession, "sessionCode">,
): boolean {
  return (
    session.sessionCode === STAFF_SESSION_CODE ||
    reservation.guestName.startsWith(ROOM_DECK_GUEST_PREFIX)
  );
}

export function sessionRemainingSeconds(
  expiresAt: string,
  now = new Date(),
): number {
  return Math.max(
    0,
    Math.floor((parseISO(expiresAt).getTime() - now.getTime()) / 1000),
  );
}

export { isSessionLive } from "./session-utils";

async function saveSession(
  reservationId: string,
  code: string,
  durationMinutes: number,
  expiresAt: string,
  demo: boolean,
): Promise<SingaSession> {
  const now = new Date().toISOString();

  if (demo) {
    return demoActivateSinga(reservationId, durationMinutes, code);
  }

  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("singa_sessions")
    .insert({
      reservation_id: reservationId,
      session_code: code,
      duration_minutes: durationMinutes,
      activated_at: now,
      expires_at: expiresAt,
    })
    .select("*")
    .single();

  if (error) throw new Error(error.message);
  return rowToSinga(data as SingaRow);
}

async function markCheckedIn(
  reservationId: string,
  demo: boolean,
): Promise<void> {
  if (demo) {
    demoUpdateReservation(reservationId, { status: "checked_in" });
    return;
  }

  const supabase = createAdminClient();
  await supabase
    .from("reservations")
    .update({ status: "checked_in" })
    .eq("id", reservationId);
}

async function updateSession(
  session: SingaSession,
  patch: Pick<SingaSession, "sessionCode" | "durationMinutes" | "expiresAt">,
  demo: boolean,
): Promise<SingaSession> {
  if (demo) {
    return demoUpdateSingaSession(session.id, session.reservationId, patch);
  }

  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("singa_sessions")
    .update({
      session_code: patch.sessionCode,
      duration_minutes: patch.durationMinutes,
      expires_at: patch.expiresAt,
    })
    .eq("id", session.id)
    .select("*")
    .single();

  if (error) throw new Error(error.message);
  return rowToSinga(data as SingaRow);
}

/** Start a staff-controlled room timer without creating a guest Singa code. */
export async function startStaffSingaSession(
  reservation: Reservation,
  demo: boolean,
  durationMinutes: number,
): Promise<{ session: SingaSession; remainingMinutes: number }> {
  if (reservation.bookingType !== "karaoke") {
    throw new Error("Singa start is only for karaoke rooms");
  }

  if (reservation.paymentStatus !== "paid") {
    throw new Error("Payment must be complete before room start");
  }

  const remainingMinutes = Math.max(
    0,
    Math.min(480, Math.floor(durationMinutes)),
  );
  if (remainingMinutes < 5) {
    throw new Error("Room start requires at least 5 minutes");
  }

  const now = new Date();
  const expiresAt = addMinutes(now, remainingMinutes).toISOString();
  const session = await saveSession(
    reservation.id,
    STAFF_SESSION_CODE,
    remainingMinutes,
    expiresAt,
    demo,
  );
  await markCheckedIn(reservation.id, demo);

  return { session, remainingMinutes };
}

/** Create a Singa code for remaining booking time and check the guest in. */
export async function checkInWithSinga(
  reservation: Reservation,
  demo: boolean,
  durationOverrideMinutes?: number,
): Promise<{ session: SingaSession; remainingMinutes: number }> {
  if (reservation.bookingType !== "karaoke") {
    throw new Error("Singa check-in is only for karaoke rooms");
  }

  if (reservation.paymentStatus !== "paid") {
    throw new Error("Payment must be complete before Singa check-in");
  }

  if (!isSingaConfigured()) {
    throw new Error(
      "Singa is not configured (SINGA_USERNAME, SINGA_PASSWORD)",
    );
  }

  const remainingMinutes =
    durationOverrideMinutes !== undefined
      ? Math.max(0, Math.min(480, Math.floor(durationOverrideMinutes)))
      : singaDurationFromReservation(
          reservation.startsAt,
          reservation.endsAt,
        );
  if (remainingMinutes < 5) {
    throw new Error(
      "Less than 5 minutes remain on this booking — extend the reservation or mark no-show",
    );
  }

  const records = await createSingaCodes(remainingMinutes, 1);
  const code = records[0].code.toUpperCase();
  const now = new Date();
  const expiresAt = addMinutes(now, remainingMinutes).toISOString();

  const session = await saveSession(
    reservation.id,
    code,
    remainingMinutes,
    expiresAt,
    demo,
  );
  await markCheckedIn(reservation.id, demo);

  return { session, remainingMinutes };
}

/** Extend or reduce a staff-controlled room timer without creating a new code. */
export async function adjustStaffSingaSession(
  session: SingaSession,
  adjustMinutes: number,
  demo: boolean,
): Promise<SingaSession> {
  const currentExpiresAt = parseISO(session.expiresAt);
  const nextExpiresAt = addMinutes(currentExpiresAt, adjustMinutes);
  const minimumExpiresAt = addMinutes(new Date(), 5);

  if (nextExpiresAt < minimumExpiresAt) {
    throw new Error("Cannot adjust below 5 minutes");
  }

  const durationMinutes = Math.max(
    1,
    Math.round(
      (nextExpiresAt.getTime() - parseISO(session.activatedAt).getTime()) /
        60_000,
    ),
  );

  return updateSession(
    session,
    {
      sessionCode: STAFF_SESSION_CODE,
      durationMinutes,
      expiresAt: nextExpiresAt.toISOString(),
    },
    demo,
  );
}

/** Issue a new Singa code with adjusted remaining time (add or subtract minutes). */
export async function adjustSingaSession(
  reservation: Reservation,
  session: SingaSession,
  adjustMinutes: number,
  demo: boolean,
): Promise<SingaSession> {
  if (!isSingaConfigured()) {
    throw new Error("Singa is not configured");
  }

  const currentRemaining = singaRemainingMinutes(session.expiresAt);
  const nextRemaining = Math.max(5, Math.min(480, currentRemaining + adjustMinutes));

  if (nextRemaining === currentRemaining && adjustMinutes !== 0) {
    throw new Error("Cannot adjust below 5 minutes");
  }

  const records = await createSingaCodes(nextRemaining, 1);
  const code = records[0].code.toUpperCase();
  const now = new Date();
  const expiresAt = addMinutes(now, nextRemaining).toISOString();

  return saveSession(reservation.id, code, nextRemaining, expiresAt, demo);
}

/** End the active session early and mark the reservation completed. */
export async function endSingaSession(
  reservation: Reservation,
  session: SingaSession,
  demo: boolean,
): Promise<SingaSession> {
  const now = new Date().toISOString();

  if (demo) {
    const ended = demoEndSingaSession(session.id, reservation.id);
    demoUpdateReservation(reservation.id, { status: "completed" });
    return ended;
  }

  const supabase = createAdminClient();
  await supabase
    .from("singa_sessions")
    .update({
      expires_at: now,
      session_code: "ENDED",
      duration_minutes: Math.max(
        1,
        differenceInMinutes(new Date(now), parseISO(session.activatedAt)),
      ),
    })
    .eq("id", session.id);

  await supabase
    .from("reservations")
    .update({ status: "completed" })
    .eq("id", reservation.id);

  return {
    ...session,
    sessionCode: "ENDED",
    expiresAt: now,
  };
}

export async function listLiveRoomSessions(
  dayIso: string,
): Promise<RoomLiveSession[]> {
  if (!isSupabaseConfigured()) {
    return demoListActiveRoomSessions(dayIso);
  }

  const supabase = createAdminClient();
  const { start, end } = venueDayQueryBounds(dayIso);

  const { data: reservations, error } = await supabase
    .from("reservations")
    .select("id, resource_code, guest_name, status, starts_at")
    .eq("booking_type", "karaoke")
    .gte("starts_at", start)
    .lte("starts_at", end);

  if (error) throw new Error(error.message);

  const now = new Date();
  const rooms: RoomLiveSession[] = [];

  for (const row of reservations ?? []) {
    if (reservationDayInVenue(row.starts_at) !== dayIso) continue;

    const { data: sessions } = await supabase
      .from("singa_sessions")
      .select("*")
      .eq("reservation_id", row.id)
      .order("created_at", { ascending: false })
      .limit(1);

    const latest = sessions?.[0] as SingaRow | undefined;
    if (!latest) continue;

    const session = rowToSinga(latest);
    if (!isSessionLive(session, now)) continue;
    if (row.status !== "checked_in") continue;

    const { resourceByCode } = await import("@/lib/constants");
    const resource = resourceByCode(row.resource_code);

    rooms.push({
      resourceCode: row.resource_code,
      resourceName: resource?.name ?? row.resource_code,
      reservationId: row.id,
      guestName: row.guest_name,
      sessionId: session.id,
      sessionCode: session.sessionCode,
      staffStarted: isStaffControlledSingaSession(
        { guestName: row.guest_name },
        session,
      ),
      expiresAt: session.expiresAt,
      remainingSeconds: sessionRemainingSeconds(session.expiresAt, now),
    });
  }

  return rooms.sort((a, b) => a.resourceCode.localeCompare(b.resourceCode));
}

export async function getReservationForSession(
  id: string,
  demo: boolean,
): Promise<Reservation | null> {
  if (demo) return demoGetReservation(id);
  const supabase = createAdminClient();
  const { data } = await supabase
    .from("reservations")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (!data) return null;
  return rowToReservation(data as ReservationRow);
}
