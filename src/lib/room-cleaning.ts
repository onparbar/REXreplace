import "server-only";

import { addMinutes, parseISO, subHours } from "date-fns";
import { resourceByCode } from "@/lib/constants";
import {
  getImportedSchedule,
  mergeImportedReservations,
} from "@/lib/entertainment-schedule/client";
import {
  demoListAllReservations,
  demoListSinga,
} from "@/lib/reservations/demo-store";
import { rowToReservation, rowToSinga, type ReservationRow, type SingaRow } from "@/lib/reservations/map";
import {
  singaDurationFromReservation,
  singaEarliestCheckInAt,
  SINGA_EARLY_CHECKIN_MINUTES,
} from "@/lib/reservations/codes";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import type { Reservation, SingaSession } from "@/lib/types/reservation";
import { operatingDayInVenue } from "@/lib/venue-time";
import {
  ROOM_CLEANING_MINUTES,
  type RoomCleaningAlert,
} from "@/lib/room-cleaning-shared";
import type { CleaningLogEntry } from "@/lib/cleaning-history";

export type { RoomCleaningAlert } from "@/lib/room-cleaning-shared";

const EVENT_TYPE = "karaoke_room_cleaning_required";
const TURNOVER_LOOKBACK_HOURS = 12;

type CleaningEventRow = {
  id: string;
  target_uuid: string | null;
  target_id: string | null;
  payload: unknown;
  processed_at: string | null;
};

type DemoCleaningEvent = {
  alert: RoomCleaningAlert;
  processedAt: string | null;
};

const demoCleaningEvents = new Map<string, DemoCleaningEvent>();
const demoCleaningLog: CleaningLogEntry[] = [];

function previousDay(dayIso: string): string {
  const date = new Date(`${dayIso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}

async function cleaningEventId(sourceReservationId: string): Promise<string> {
  const bytes = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`${EVENT_TYPE}:${sourceReservationId}`),
    ),
  ).slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function isTurnoverReservation(reservation: Reservation): boolean {
  return (
    reservation.bookingType === "karaoke" &&
    reservation.paymentStatus === "paid" &&
    ["confirmed", "checked_in", "completed"].includes(reservation.status)
  );
}

function alertForReservation(
  id: string,
  reservation: Reservation,
): RoomCleaningAlert {
  return {
    id,
    sourceReservationId: reservation.id,
    resourceCode: reservation.resourceCode,
    resourceName:
      resourceByCode(reservation.resourceCode)?.name ?? reservation.resourceName,
    endedAt: reservation.endsAt,
    deadlineAt: addMinutes(
      parseISO(reservation.endsAt),
      ROOM_CLEANING_MINUTES,
    ).toISOString(),
    guestReadyAt: null,
    guestReservationId: null,
  };
}

function parseAlert(row: CleaningEventRow): RoomCleaningAlert | null {
  const payload =
    row.payload && typeof row.payload === "object"
      ? (row.payload as Record<string, unknown>)
      : {};
  const sourceReservationId =
    typeof payload.sourceReservationId === "string"
      ? payload.sourceReservationId
      : row.target_uuid;
  const resourceCode =
    typeof payload.resourceCode === "string"
      ? payload.resourceCode
      : row.target_id;
  const endedAt = typeof payload.endedAt === "string" ? payload.endedAt : null;
  const deadlineAt =
    typeof payload.deadlineAt === "string" ? payload.deadlineAt : null;
  if (!sourceReservationId || !resourceCode || !endedAt || !deadlineAt) {
    return null;
  }

  return {
    id: row.id,
    sourceReservationId,
    resourceCode,
    resourceName:
      typeof payload.resourceName === "string"
        ? payload.resourceName
        : resourceByCode(resourceCode)?.name ?? resourceCode,
    endedAt,
    deadlineAt,
    guestReadyAt:
      typeof payload.guestReadyAt === "string" ? payload.guestReadyAt : null,
    guestReservationId:
      typeof payload.guestReservationId === "string"
        ? payload.guestReservationId
        : null,
  };
}

function eventPayload(alert: RoomCleaningAlert): Record<string, unknown> {
  return {
    sourceReservationId: alert.sourceReservationId,
    resourceCode: alert.resourceCode,
    resourceName: alert.resourceName,
    endedAt: alert.endedAt,
    deadlineAt: alert.deadlineAt,
    guestReadyAt: alert.guestReadyAt,
    guestReservationId: alert.guestReservationId,
  };
}

type TurnoverSnapshot = { reservations: Reservation[]; occupiedRooms: Set<string> };

function projectTurnovers(
  reservations: Reservation[], latestSessions: Map<string, SingaSession>, now: Date,
): TurnoverSnapshot {
  const occupiedRooms = new Set<string>();
  const projected = reservations.filter(isTurnoverReservation).map(reservation => {
    const session = latestSessions.get(reservation.id);
    if (!session) return reservation;
    const activated = Date.parse(session.activatedAt);
    const ended = Date.parse(session.expiresAt);
    // A stored session from before a rescheduled booking does not describe its current room use.
    if (!Number.isFinite(activated) || !Number.isFinite(ended) || ended < activated ||
        activated < singaEarliestCheckInAt(reservation.startsAt).getTime() || activated > now.getTime()) return reservation;
    if (session.sessionCode === "ENDED") {
      return reservation.status === "completed" ? { ...reservation, endsAt: session.expiresAt } : reservation;
    }
    if (ended > now.getTime()) occupiedRooms.add(reservation.resourceCode);
    // A restarted/extended timer can outlive the paid booking window; do not alert while it is running.
    return ended > Date.parse(reservation.endsAt) ? { ...reservation, endsAt: session.expiresAt } : reservation;
  });
  return { reservations: projected, occupiedRooms };
}

async function loadTurnoverReservations(now: Date, activeSourceIds: string[] = []): Promise<TurnoverSnapshot> {
  if (!isSupabaseConfigured()) {
    const reservations = demoListAllReservations().filter(isTurnoverReservation);
    return projectTurnovers(reservations, new Map(reservations.map(reservation => [reservation.id, demoListSinga(reservation.id)[0]])), now);
  }

  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("reservations")
    .select("*")
    .eq("booking_type", "karaoke")
    .eq("payment_status", "paid")
    .in("status", ["confirmed", "checked_in", "completed"])
    .gte("ends_at", subHours(now, TURNOVER_LOOKBACK_HOURS).toISOString())
    .lte("starts_at", addMinutes(now, SINGA_EARLY_CHECKIN_MINUTES).toISOString())
    .order("ends_at", { ascending: true });
  if (error) throw new Error(error.message);

  const local = ((data ?? []) as ReservationRow[]).map(rowToReservation);
  // Include active-alert sources that have since moved into the future, so those alerts can resolve.
  const missing = [...new Set(activeSourceIds.filter(id => isUuid(id) && !local.some(row => row.id === id)))];
  if (missing.length) {
    const { data: moved, error: movedError } = await supabase.from("reservations").select("*").in("id", missing);
    if (movedError) throw new Error(movedError.message);
    local.push(...((moved ?? []) as ReservationRow[]).map(rowToReservation));
  }
  let merged = local;
  try {
    const operatingDay = operatingDayInVenue(now.toISOString());
    const imported = await getImportedSchedule(
      previousDay(operatingDay),
      operatingDay,
    );
    merged = mergeImportedReservations(local, imported.reservations);
  } catch { /* Local room state remains available when the external schedule is unavailable. */ }

  const latest = new Map<string, SingaSession>();
  const ids = local.map(reservation => reservation.id);
  // Read stored sessions only; cleaning detection must never call the live Singa provider.
  for (let index = 0; index < ids.length; index += 100) {
    for (let offset = 0; ; offset += 1000) {
      const { data: sessions, error: sessionError } = await supabase.from("singa_sessions").select("*")
        .in("reservation_id", ids.slice(index, index + 100))
        .order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + 999);
      if (sessionError) throw new Error(sessionError.message);
      for (const row of (sessions ?? []) as SingaRow[]) {
        if (!latest.has(row.reservation_id)) latest.set(row.reservation_id, rowToSinga(row));
      }
      if ((sessions?.length ?? 0) < 1000) break;
    }
  }
  return projectTurnovers(merged, latest, now);
}

async function ensureDemoCleaningAlerts(now: Date): Promise<void> {
  const { reservations, occupiedRooms } = await loadTurnoverReservations(now);
  for (const event of demoCleaningEvents.values()) {
    if (occupiedRooms.has(event.alert.resourceCode)) event.processedAt = now.toISOString();
  }
  for (const reservation of reservations) {
    const id = await cleaningEventId(reservation.id);
    const existing = demoCleaningEvents.get(id);
    if (occupiedRooms.has(reservation.resourceCode)) continue;
    if (parseISO(reservation.endsAt) > now) {
      if (existing?.processedAt === null) {
        existing.processedAt = now.toISOString();
      }
      continue;
    }
    if (existing?.alert.endedAt === reservation.endsAt) continue;
    demoCleaningEvents.set(id, {
      alert: alertForReservation(id, reservation),
      processedAt: null,
    });
  }
}

async function ensureStoredCleaningAlerts(now: Date): Promise<void> {
  const supabase = createAdminClient();

  const { data: activeRows, error: activeError } = await supabase
    .from("gotab_webhook_events")
    .select("id, target_uuid, target_id, payload, processed_at")
    .eq("event_type", EVENT_TYPE)
    .is("processed_at", null);
  if (activeError) throw new Error(activeError.message);

  const active = ((activeRows ?? []) as CleaningEventRow[]).map(row => ({ row, alert: parseAlert(row) }));
  const { reservations, occupiedRooms } = await loadTurnoverReservations(now,
    active.flatMap(({ alert }) => alert ? [alert.sourceReservationId] : []));
  const currentById = new Map(reservations.map((reservation) => [reservation.id, reservation]));
  const due = reservations.filter((reservation) => parseISO(reservation.endsAt) <= now && !occupiedRooms.has(reservation.resourceCode));

  for (const { row, alert } of active) {
    if (!alert) continue;
    const occupied = occupiedRooms.has(alert.resourceCode);
    if (!occupied && row.payload && typeof row.payload === "object" && "roomTransferId" in row.payload) continue;
    const current = currentById.get(alert.sourceReservationId);
    if (occupied || (current && parseISO(current.endsAt) > now)) {
      const { error } = await supabase
        .from("gotab_webhook_events")
        .update({
          processed_at: now.toISOString(),
          processing_error: occupied ? "superseded_by_live_room_session" : "superseded_by_reservation_extension",
        })
        .eq("id", alert.id)
        .eq("event_type", EVENT_TYPE)
        .is("processed_at", null);
      if (error) throw new Error(error.message);
    }
  }

  if (!due.length) return;
  const dueWithIds = await Promise.all(
    due.map(async (reservation) => ({
      reservation,
      id: await cleaningEventId(reservation.id),
    })),
  );
  const ids = dueWithIds.map(({ id }) => id);
  const { data: existingRows, error: existingError } = await supabase
    .from("gotab_webhook_events")
    .select("id, target_uuid, target_id, payload, processed_at")
    .eq("event_type", EVENT_TYPE)
    .in("id", ids);
  if (existingError) throw new Error(existingError.message);
  const existingById = new Map(
    ((existingRows ?? []) as CleaningEventRow[]).map((row) => [row.id, row]),
  );

  for (const { reservation, id } of dueWithIds) {
    const nextAlert = alertForReservation(id, reservation);
    const existing = existingById.get(id);
    const existingAlert = existing ? parseAlert(existing) : null;
    if (existingAlert?.endedAt === reservation.endsAt) continue;

    const row = {
      id,
      event_type: EVENT_TYPE,
      target_uuid: reservation.id,
      target_id: reservation.resourceCode,
      payload: eventPayload(nextAlert),
      signature_valid: true,
      processed_at: null,
      processing_error: null,
      reservation_id: isUuid(reservation.id) ? reservation.id : null,
    };
    const { error } = await supabase
      .from("gotab_webhook_events")
      .upsert(row, { onConflict: "id" });
    if (error) throw new Error(error.message);
  }
}

export async function ensureRoomCleaningAlerts(
  now = new Date(),
): Promise<void> {
  if (!isSupabaseConfigured()) return ensureDemoCleaningAlerts(now);
  return ensureStoredCleaningAlerts(now);
}

export async function listRoomCleaningAlerts(
  now = new Date(),
): Promise<RoomCleaningAlert[]> {
  await ensureRoomCleaningAlerts(now);
  if (!isSupabaseConfigured()) {
    return [...demoCleaningEvents.values()]
      .filter((event) => event.processedAt === null)
      .map((event) => event.alert)
      .sort(compareAlerts);
  }

  const { data, error } = await createAdminClient()
    .from("gotab_webhook_events")
    .select("id, target_uuid, target_id, payload, processed_at")
    .eq("event_type", EVENT_TYPE)
    .is("processed_at", null)
    .order("created_at", { ascending: false })
    .limit(30);
  if (error) throw new Error(error.message);
  return ((data ?? []) as CleaningEventRow[])
    .map(parseAlert)
    .filter((alert): alert is RoomCleaningAlert => alert !== null)
    .sort(compareAlerts);
}

function compareAlerts(a: RoomCleaningAlert, b: RoomCleaningAlert): number {
  if (Boolean(a.guestReadyAt) !== Boolean(b.guestReadyAt)) {
    return a.guestReadyAt ? -1 : 1;
  }
  return a.endedAt.localeCompare(b.endedAt);
}

export function latestCleaningAlertsByRoom(
  alerts: RoomCleaningAlert[],
): Map<string, RoomCleaningAlert> {
  const byRoom = new Map<string, RoomCleaningAlert>();
  for (const alert of alerts) {
    const current = byRoom.get(alert.resourceCode);
    if (!current || current.endedAt < alert.endedAt) {
      byRoom.set(alert.resourceCode, alert);
    }
  }
  return byRoom;
}

export function cleaningAlertAppliesToReservation(
  alert: RoomCleaningAlert | undefined,
  reservation: Reservation,
  now = new Date(),
): boolean {
  if (
    !alert ||
    reservation.bookingType !== "karaoke" ||
    reservation.paymentStatus !== "paid" ||
    reservation.status !== "confirmed"
  ) {
    return false;
  }
  if (alert.resourceCode !== reservation.resourceCode) return false;
  if (alert.sourceReservationId === reservation.id) return false;
  if (parseISO(alert.endedAt) > now) return false;
  if (now < singaEarliestCheckInAt(reservation.startsAt)) return false;
  return (
    singaDurationFromReservation(
      reservation.startsAt,
      reservation.endsAt,
      now,
    ) >= 5
  );
}

export async function activeCleaningAlertForReservation(
  reservation: Reservation,
  now = new Date(),
): Promise<RoomCleaningAlert | null> {
  const alert = latestCleaningAlertsByRoom(
    await listRoomCleaningAlerts(now),
  ).get(reservation.resourceCode);
  return cleaningAlertAppliesToReservation(alert, reservation, now)
    ? alert ?? null
    : null;
}

export async function markRoomCleaned(alertId: string, employeeName: string): Promise<void> {
  if (employeeName.trim().length < 2) throw new Error("Employee sign-in required");
  const cleanedAt = new Date().toISOString();
  if (!isSupabaseConfigured()) {
    const event = demoCleaningEvents.get(alertId);
    if (!event || event.processedAt) return;
    const latest = latestCleaningAlertsByRoom([...demoCleaningEvents.values()].filter((row) => !row.processedAt).map((row) => row.alert)).get(event.alert.resourceCode);
    if (latest?.endedAt !== event.alert.endedAt) throw new Error("Room cleaning alert changed. Refresh and try again.");
    demoCleaningLog.push({ id: crypto.randomUUID(), resourceCode: event.alert.resourceCode, employeeName, endedAt: event.alert.endedAt, guestReadyAt: event.alert.guestReadyAt, cleanedAt });
    for (const candidate of demoCleaningEvents.values()) {
      if (candidate.alert.resourceCode === event.alert.resourceCode) {
        candidate.processedAt = cleanedAt;
      }
    }
    return;
  }

  const { error } = await createAdminClient().rpc("complete_room_cleaning", { p_alert_id: alertId, p_employee_name: employeeName });
  if (error) throw new Error(error.message);
}

export async function cleaningLogForRange(start: string, endExclusive: string): Promise<CleaningLogEntry[]> {
  if (!isSupabaseConfigured()) return demoCleaningLog.filter((entry) => entry.cleanedAt >= start && entry.cleanedAt < endExclusive);
  const rows: CleaningLogEntry[] = [];
  const db = createAdminClient();
  for (let offset = 0; offset < 50_000; offset += 1000) {
    const { data, error } = await db.from("room_cleaning_log").select("*").gte("cleaned_at", start).lt("cleaned_at", endExclusive)
      .order("cleaned_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + 999);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []).map((row) => ({ id: row.id, resourceCode: row.resource_code, employeeName: row.employee_name, endedAt: row.ended_at, guestReadyAt: row.guest_ready_at, cleanedAt: row.cleaned_at })));
    if ((data?.length ?? 0) < 1000) return rows;
  }
  throw new Error("Choose a shorter date range to load the full cleaning log");
}

export async function markGuestReadyForCleaning(
  reservation: Reservation,
  now = new Date(),
): Promise<RoomCleaningAlert> {
  const alert = await activeCleaningAlertForReservation(reservation, now);
  if (!alert) {
    throw new Error("This room no longer needs a cleaning alert");
  }
  const next: RoomCleaningAlert = {
    ...alert,
    guestReadyAt: alert.guestReadyAt ?? now.toISOString(),
    guestReservationId: reservation.id,
  };

  if (!isSupabaseConfigured()) {
    demoCleaningEvents.set(alert.id, { alert: next, processedAt: null });
    return next;
  }

  const db = createAdminClient();
  const { data: current, error: loadError } = await db.from("gotab_webhook_events").select("payload, processed_at").eq("id", alert.id).maybeSingle();
  if (loadError) throw new Error(loadError.message);
  const payload = current?.payload && typeof current.payload === "object" ? current.payload : {};
  if (!current || current.processed_at || payload.endedAt !== alert.endedAt) throw new Error("This room no longer needs a cleaning alert");
  const { data: updated, error } = await db
    .from("gotab_webhook_events")
    .update({ payload: { ...payload, ...eventPayload(next) } })
    .eq("id", alert.id)
    .eq("event_type", EVENT_TYPE)
    .is("processed_at", null)
    .select("id").maybeSingle();
  if (error) throw new Error(error.message);
  if (!updated) throw new Error("This room no longer needs a cleaning alert");
  return next;
}
