import { addMinutes, differenceInMinutes, parseISO } from "date-fns";
import { RESOURCES, resourceByCode } from "@/lib/constants";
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
  canStartSingaAt,
  SINGA_EARLY_CHECKIN_MINUTES,
  SINGA_SESSION_BUFFER_MINUTES,
  singaDurationFromReservation,
  singaRemainingMinutes,
} from "@/lib/reservations/codes";
import { rowToSinga, rowToReservation, type ReservationRow, type SingaRow } from "@/lib/reservations/map";
import type { Reservation, SingaSession } from "@/lib/types/reservation";
import {
  createSingaDeviceSession,
  deleteSingaTimerSession,
  listSingaTimerDevices,
  updateSingaTimerSession,
  type SingaTimerDevice,
  type SingaTimerSession,
} from "./client";
import { isSingaConfigured } from "./config";
import { isSessionLive } from "./session-utils";
import { operatingDayInVenue, reservationDayInVenue } from "@/lib/venue-time";
import {
  assertKaraokeEndTime,
  bookingClosingTime,
  KARAOKE_END_TIME_ERROR,
} from "@/lib/reservations/venue-hours";
import { assertRoomNotTransferring } from "./live-transfer";

export type RoomLiveSession = {
  resourceCode: string;
  resourceName: string;
  reservationId: string | null;
  guestName: string;
  sessionId: string;
  sessionCode: string;
  staffStarted: boolean;
  activatedAt: string;
  expiresAt: string;
  remainingSeconds: number;
  source: "reservation" | "singa_device";
};

export const STAFF_SESSION_CODE = "STAFF";
const ROOM_DECK_GUEST_PREFIX = "Room Deck - ";
const STAFF_SESSION_PREFIX = `${STAFF_SESSION_CODE}:`;

const ROOM_DEVICE_ALIASES: Record<string, string[]> = {
  DI: ["disco", "disco inferno"],
  GR: ["gem room", "the gem room", "gem"],
  OR: ["ocean room", "the ocean room", "ocean"],
  P: ["prime", "the prime"],
  RR: ["royal", "royal room"],
};

export function isStaffControlledSingaSession(
  reservation: Pick<Reservation, "guestName">,
  session: Pick<SingaSession, "sessionCode">,
): boolean {
  return (
    isStaffSessionCode(session.sessionCode) ||
    reservation.guestName.startsWith(ROOM_DECK_GUEST_PREFIX)
  );
}

function isStaffSessionCode(code: string): boolean {
  return code === STAFF_SESSION_CODE || code.startsWith(STAFF_SESSION_PREFIX);
}

function staffSessionCode(singaSessionId?: number | string | null): string {
  return singaSessionId
    ? `${STAFF_SESSION_PREFIX}${singaSessionId}`
    : STAFF_SESSION_CODE;
}

function externalStaffSessionId(session: SingaSession): string | null {
  if (!session.sessionCode.startsWith(STAFF_SESSION_PREFIX)) return null;
  return session.sessionCode.slice(STAFF_SESSION_PREFIX.length) || null;
}

function normalizedDeviceName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function resourceCodeForDevice(device: SingaTimerDevice): string | null {
  const name = normalizedDeviceName(device.name);
  const scored = RESOURCES.filter((resource) => resource.bookingType === "karaoke")
    .map((resource) => {
      const aliases = ROOM_DEVICE_ALIASES[resource.code] ?? [resource.code];
      const normalizedAliases = aliases.map(normalizedDeviceName);
      const exactIndex = normalizedAliases.findIndex((alias) => name === alias);
      if (exactIndex >= 0) return { resourceCode: resource.code, score: exactIndex };

      const fuzzyIndex = normalizedAliases.findIndex(
        (alias) => name.includes(alias) || alias.includes(name),
      );
      if (fuzzyIndex >= 0) {
        return { resourceCode: resource.code, score: 100 + fuzzyIndex };
      }

      return null;
    })
    .filter((entry): entry is { resourceCode: string; score: number } =>
      Boolean(entry),
    )
    .sort((a, b) => a.score - b.score);

  return scored[0]?.resourceCode ?? null;
}

function configuredDeviceId(resourceCode: string): string | null {
  const direct = process.env[`SINGA_DEVICE_ID_${resourceCode}`]?.trim();
  if (direct) return direct;

  const json = process.env.SINGA_DEVICE_MAP_JSON?.trim();
  if (!json) return null;

  try {
    const parsed = JSON.parse(json) as Record<string, unknown>;
    const value = parsed[resourceCode];
    return typeof value === "string" && value.trim() ? value.trim() : null;
  } catch {
    throw new Error("SINGA_DEVICE_MAP_JSON must be valid JSON");
  }
}

function deviceLastAccessMs(device: SingaTimerDevice): number {
  return device.last_access ? Date.parse(device.last_access) || 0 : 0;
}

function activeDeviceSession(
  device: SingaTimerDevice,
  now = new Date(),
): SingaTimerSession | null {
  if (!device.session) return null;
  if (device.session.is_active === false) return null;
  return parseISO(device.session.expires_at).getTime() > now.getTime()
    ? device.session
    : null;
}

export async function resolveSingaDeviceForRoom(
  resourceCode: string,
  options?: { transfer?: boolean; earlyStartId?: string },
): Promise<SingaTimerDevice> {
  if (!options?.transfer) await assertRoomNotTransferring(resourceCode, options?.earlyStartId);
  const devices = await listSingaTimerDevices();
  const configured = configuredDeviceId(resourceCode);
  if (configured) {
    const match = devices.find((device) => device.id === configured);
    if (match) return match;
  }

  const aliases = ROOM_DEVICE_ALIASES[resourceCode] ?? [resourceCode];
  const normalizedAliases = aliases.map(normalizedDeviceName);
  const scored = devices
    .map((device) => {
      const name = normalizedDeviceName(device.name);
      const exactIndex = normalizedAliases.findIndex((alias) => name === alias);
      if (exactIndex >= 0) return { device, score: exactIndex };

      const fuzzyIndex = normalizedAliases.findIndex(
        (alias) => name.includes(alias) || alias.includes(name),
      );
      if (fuzzyIndex >= 0) return { device, score: 100 + fuzzyIndex };

      return null;
    })
    .filter((entry): entry is { device: SingaTimerDevice; score: number } =>
      Boolean(entry),
    )
    .sort((a, b) => {
      if (a.score !== b.score) return a.score - b.score;
      return deviceLastAccessMs(b.device) - deviceLastAccessMs(a.device);
    });

  const match = scored[0]?.device;
  if (!match) {
    throw new Error(
      `No Singa device matched room ${resourceCode}. Add SINGA_DEVICE_ID_${resourceCode} or SINGA_DEVICE_MAP_JSON.`,
    );
  }

  return match;
}

export async function startSingaDeviceForRoom(
  resourceCode: string,
  durationMinutes: number,
  exactExpiresAt?: string,
): Promise<SingaTimerSession> {
  const device = await resolveSingaDeviceForRoom(resourceCode);
  if (activeDeviceSession(device)) {
    throw new Error(
      `${device.name} is already running in Singa. Ask staff to verify the room before check-in.`,
    );
  }
  const session = await createSingaDeviceSession(device.id, durationMinutes);
  if (!exactExpiresAt || session.expires_at === exactExpiresAt) return session;
  return updateSingaTimerSession(session.id, exactExpiresAt);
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

function minutesUntil(expiresAt: string, now = new Date()): number {
  return Math.max(
    1,
    Math.ceil((parseISO(expiresAt).getTime() - now.getTime()) / 60_000),
  );
}

function normalizeSingaDurationMinutes(durationMinutes: number): number {
  return Math.max(0, Math.min(480, Math.floor(durationMinutes)));
}

function addSingaSessionBuffer(durationMinutes: number): number {
  return Math.min(
    480,
    normalizeSingaDurationMinutes(durationMinutes) +
      SINGA_SESSION_BUFFER_MINUTES,
  );
}

function assertReservationCanStartCode(reservation: Reservation): void {
  if (!canStartSingaAt(reservation.startsAt)) {
    throw new Error(
      `Room can only be started ${SINGA_EARLY_CHECKIN_MINUTES} minutes before the reservation time`,
    );
  }
}

async function activateOrSetSingaDevice(
  resourceCode: string,
  durationMinutes: number,
  latestExpiresAt: string,
  refuseActiveRoom = false,
): Promise<SingaTimerSession> {
  const device = await resolveSingaDeviceForRoom(resourceCode);
  const expiresAt = new Date(Math.min(
    addMinutes(new Date(), durationMinutes).getTime(),
    new Date(latestExpiresAt).getTime(),
  )).toISOString();
  const active = activeDeviceSession(device);

  if (active) {
    if (refuseActiveRoom) throw new Error("This room is still running in Singa. A buffer override cannot replace an active guest's timer.");
    return updateSingaTimerSession(active.id, expiresAt);
  }

  const session = await createSingaDeviceSession(device.id, durationMinutes);
  return new Date(session.expires_at) > new Date(latestExpiresAt)
    ? updateSingaTimerSession(session.id, latestExpiresAt)
    : session;
}

async function setStaffDeviceExpiration(
  reservation: Reservation,
  session: SingaSession,
  expiresAt: string,
): Promise<SingaTimerSession> {
  const device = await resolveSingaDeviceForRoom(reservation.resourceCode);
  const active = activeDeviceSession(device);
  const externalId = externalStaffSessionId(session);
  const sessionId = active?.id ?? externalId;

  if (sessionId) {
    try {
      return await updateSingaTimerSession(sessionId, expiresAt);
    } catch (e) {
      if (active) throw e;
    }
  }

  return createSingaDeviceSession(device.id, minutesUntil(expiresAt));
}

async function stopStaffDeviceSession(
  reservation: Reservation,
  session: SingaSession,
): Promise<void> {
  const device = await resolveSingaDeviceForRoom(reservation.resourceCode);
  const active = activeDeviceSession(device);
  const sessionId = active?.id ?? externalStaffSessionId(session);
  if (!sessionId) return;

  try {
    await deleteSingaTimerSession(sessionId);
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    if (!message.includes("(404 ")) throw e;
  }
}

async function stopCurrentDeviceSessionForRoom(
  resourceCode: string,
): Promise<void> {
  const device = await resolveSingaDeviceForRoom(resourceCode);
  const active = activeDeviceSession(device);
  if (!active) return;

  try {
    await deleteSingaTimerSession(active.id);
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    if (!message.includes("(404 ")) throw e;
  }
}

export async function stopExternalSingaDeviceSession(
  resourceCode: string,
  sessionId: string,
): Promise<void> {
  if (!isSingaConfigured()) {
    throw new Error(
      "Singa is not configured (SINGA_USERNAME, SINGA_PASSWORD)",
    );
  }

  const device = await resolveSingaDeviceForRoom(resourceCode);
  const active = activeDeviceSession(device);
  if (!active) {
    throw new Error("No live Singa timer is running for this room");
  }

  if (String(active.id) !== String(sessionId)) {
    throw new Error("The live Singa timer changed. Refresh and try again.");
  }

  try {
    await deleteSingaTimerSession(active.id);
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    if (!message.includes("(404 ")) throw e;
  }
}

/** Start a staff-controlled room timer without creating a guest Singa code. */
export async function startStaffSingaSession(
  reservation: Reservation,
  demo: boolean,
  durationMinutes: number,
  options?: { durationAlreadyIncludesBuffer?: boolean; refuseActiveRoom?: boolean; exactExpiresAt?: string },
): Promise<{ session: SingaSession; remainingMinutes: number }> {
  if (reservation.bookingType !== "karaoke") {
    throw new Error("Singa start is only for karaoke rooms");
  }

  if (reservation.paymentStatus !== "paid") {
    throw new Error("Payment must be complete before room start");
  }

  assertReservationCanStartCode(reservation);

  if (!demo && !isSingaConfigured()) {
    throw new Error(
      "Singa is not configured (SINGA_USERNAME, SINGA_PASSWORD)",
    );
  }

  const bookedMinutes = normalizeSingaDurationMinutes(durationMinutes);
  if (bookedMinutes < 5) {
    throw new Error("Room start requires at least 5 minutes");
  }
  const singaMinutes = options?.durationAlreadyIncludesBuffer
    ? bookedMinutes
    : addSingaSessionBuffer(bookedMinutes);
  const closingTime = bookingClosingTime(operatingDayInVenue(reservation.startsAt));
  const target = new Date(Math.min(
    addMinutes(new Date(), singaMinutes).getTime(),
    closingTime.getTime(),
    options?.exactExpiresAt ? new Date(options.exactExpiresAt).getTime() : Infinity,
  ));
  if (target.getTime() - Date.now() < 5 * 60_000) {
    throw new Error(KARAOKE_END_TIME_ERROR);
  }

  const remoteSession = demo
    ? null
    : await activateOrSetSingaDevice(
        reservation.resourceCode,
        singaMinutes,
        options?.exactExpiresAt ? target.toISOString() : closingTime.toISOString(),
        options?.refuseActiveRoom,
      );
  const expiresAt =
    remoteSession?.expires_at ??
    target.toISOString();
  const session = await saveSession(
    reservation.id,
    staffSessionCode(remoteSession?.id),
    minutesUntil(expiresAt),
    expiresAt,
    demo,
  );
  await markCheckedIn(reservation.id, demo);

  return { session, remainingMinutes: session.durationMinutes };
}

/** Let a guest start only their reserved room until its scheduled end. */
export async function checkInWithSinga(
  reservation: Reservation,
  demo: boolean,
  durationOverrideMinutes?: number,
  options?: { includeEarlyStartMinutes?: boolean },
): Promise<{ session: SingaSession; remainingMinutes: number }> {
  if (reservation.bookingType !== "karaoke") {
    throw new Error("Singa check-in is only for karaoke rooms");
  }

  if (reservation.paymentStatus !== "paid") {
    throw new Error("Payment must be complete before Singa check-in");
  }

  assertReservationCanStartCode(reservation);

  if (!isSingaConfigured()) {
    throw new Error(
      "Singa is not configured (SINGA_USERNAME, SINGA_PASSWORD)",
    );
  }

  const bookedMinutes =
    durationOverrideMinutes !== undefined
      ? normalizeSingaDurationMinutes(durationOverrideMinutes)
      : singaDurationFromReservation(
          reservation.startsAt,
          reservation.endsAt,
        );
  if (bookedMinutes < 5) {
    throw new Error(
      "Less than 5 minutes remain on this booking - extend the reservation or mark no-show",
    );
  }
  const remainingMinutes =
    durationOverrideMinutes !== undefined && options?.includeEarlyStartMinutes
      ? addSingaSessionBuffer(bookedMinutes)
      : bookedMinutes;
  const targetExpiresAt = durationOverrideMinutes === undefined
    ? reservation.endsAt
    : addMinutes(new Date(), remainingMinutes).toISOString();
  assertKaraokeEndTime(reservation.startsAt, targetExpiresAt);

  const remoteSession = demo
    ? null
    : await startSingaDeviceForRoom(
        reservation.resourceCode,
        remainingMinutes,
        targetExpiresAt,
      );
  const expiresAt =
    remoteSession?.expires_at ??
    targetExpiresAt;
  const session = await saveSession(
    reservation.id,
    staffSessionCode(remoteSession?.id),
    minutesUntil(expiresAt),
    expiresAt,
    demo,
  );
  await markCheckedIn(reservation.id, demo);

  return { session, remainingMinutes: session.durationMinutes };
}

/** Extend or reduce a staff-controlled room timer without creating a new code. */
export async function adjustStaffSingaSession(
  reservation: Reservation,
  session: SingaSession,
  adjustMinutes: number,
  demo: boolean,
): Promise<SingaSession> {
  const currentExpiresAt = parseISO(session.expiresAt);
  const nextExpiresAt = addMinutes(currentExpiresAt, adjustMinutes);
  assertKaraokeEndTime(reservation.startsAt, nextExpiresAt.toISOString());
  const minimumExpiresAt = addMinutes(new Date(), 5);

  if (nextExpiresAt < minimumExpiresAt) {
    throw new Error("Cannot adjust below 5 minutes");
  }

  if (!demo && !isSingaConfigured()) {
    throw new Error(
      "Singa is not configured (SINGA_USERNAME, SINGA_PASSWORD)",
    );
  }

  const durationMinutes = Math.max(
    1,
    Math.round(
      (nextExpiresAt.getTime() - parseISO(session.activatedAt).getTime()) /
        60_000,
    ),
  );

  const remoteSession =
    demo
      ? null
      : await setStaffDeviceExpiration(
          reservation,
          session,
          nextExpiresAt.toISOString(),
        );
  const expiresAt = remoteSession?.expires_at ?? nextExpiresAt.toISOString();

  return updateSession(
    session,
    {
      sessionCode: staffSessionCode(
        remoteSession?.id ?? externalStaffSessionId(session),
      ),
      durationMinutes,
      expiresAt,
    },
    demo,
  );
}

/** Set a mapped room timer to an exact expiration so paid extensions are retry-safe. */
export async function setStaffSingaSessionExpiration(
  reservation: Reservation,
  session: SingaSession,
  expiresAt: string,
  demo: boolean,
): Promise<SingaSession> {
  const target = parseISO(expiresAt);
  if (Number.isNaN(target.getTime()) || target <= new Date()) {
    throw new Error("The paid extension no longer has usable time remaining");
  }
  assertKaraokeEndTime(reservation.startsAt, expiresAt);
  if (!demo && !isSingaConfigured()) {
    throw new Error(
      "Singa is not configured (SINGA_USERNAME, SINGA_PASSWORD)",
    );
  }

  const remoteSession = demo
    ? null
    : await setStaffDeviceExpiration(
        reservation,
        session,
        target.toISOString(),
      );
  const remoteExpiresAt = remoteSession?.expires_at ?? target.toISOString();
  const durationMinutes = Math.max(
    1,
    differenceInMinutes(
      parseISO(remoteExpiresAt),
      parseISO(session.activatedAt),
    ),
  );

  return updateSession(
    session,
    {
      sessionCode: staffSessionCode(
        remoteSession?.id ?? externalStaffSessionId(session),
      ),
      durationMinutes,
      expiresAt: remoteExpiresAt,
    },
    demo,
  );
}

/** Move a legacy code session onto the reservation's device with adjusted time. */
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

  const { session: directSession } = await startStaffSingaSession(
    reservation,
    demo,
    nextRemaining,
    { durationAlreadyIncludesBuffer: true },
  );
  return directSession;
}

/** End the active session early and mark the reservation completed. */
export async function endSingaSession(
  reservation: Reservation,
  session: SingaSession,
  demo: boolean,
): Promise<SingaSession> {
  const now = new Date().toISOString();
  const staffControlled = isStaffControlledSingaSession(reservation, session);

  if (demo) {
    const ended = demoEndSingaSession(session.id, reservation.id);
    demoUpdateReservation(reservation.id, { status: "completed" });
    return ended;
  }

  if (staffControlled && !isSingaConfigured()) {
    throw new Error(
      "Singa is not configured (SINGA_USERNAME, SINGA_PASSWORD)",
    );
  }

  if (staffControlled) {
    await stopStaffDeviceSession(reservation, session);
  } else if (isSingaConfigured()) {
    await stopCurrentDeviceSessionForRoom(reservation.resourceCode);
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
    if (
      !isStaffControlledSingaSession(
        { guestName: row.guest_name },
        session,
      )
    ) {
      continue;
    }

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
      activatedAt: session.activatedAt,
      expiresAt: session.expiresAt,
      remainingSeconds: sessionRemainingSeconds(session.expiresAt, now),
      source: "reservation",
    });
  }

  const localActiveResources = new Set(rooms.map((room) => room.resourceCode));
  if (isSingaConfigured()) {
    try {
      const devices = await listSingaTimerDevices();
      for (const device of devices) {
        const active = activeDeviceSession(device, now);
        if (!active) continue;

        const resourceCode = resourceCodeForDevice(device);
        if (!resourceCode || localActiveResources.has(resourceCode)) continue;

        const resource = resourceByCode(resourceCode);
        rooms.push({
          resourceCode,
          resourceName: resource?.name ?? device.name,
          reservationId: null,
          guestName: "Live in Singa",
          sessionId: String(active.id),
          sessionCode: staffSessionCode(active.id),
          staffStarted: true,
          activatedAt:
            active.activated_at ?? active.created_at ?? now.toISOString(),
          expiresAt: active.expires_at,
          remainingSeconds: sessionRemainingSeconds(active.expires_at, now),
          source: "singa_device",
        });
        localActiveResources.add(resourceCode);
      }
    } catch (e) {
      console.warn(
        "[singa] Could not merge live device sessions:",
        e instanceof Error ? e.message : e,
      );
    }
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
