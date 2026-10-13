import "server-only";
import { captureScheduleEvidence, type ScheduleSourceSnapshot } from "./evidence";

import { differenceInMinutes, parseISO } from "date-fns";
import { RESOURCES, resourceByCode } from "@/lib/constants";
import { sortReservations } from "@/lib/reservations/map";
import type { Reservation } from "@/lib/types/reservation";
import { mergeScheduleReservations } from "./reconcile";

const DEFAULT_TIMEOUT_MS = 4_000;
const FRESH_FOR_MS = 60_000;
const MAX_CHUNK_DAYS = 31;
const MAX_TOTAL_RANGE_DAYS = 366;
const IMPORTED_ID_PREFIX = "tripleseat-";
const BIG_SHOW_RESOURCE_ID = "private-room-big-show";
const BIG_SHOW_KARAOKE_RESOURCES = RESOURCES.filter(
  (resource) => resource.bookingType === "karaoke",
);

const RESOURCE_CODE_BY_SCHEDULE_ID: Record<string, string> = {
  "private-room-disco-inferno": "DI",
  "private-room-gem": "GR",
  "private-room-ocean": "OR",
  "private-room-prime": "P",
  "private-room-royal": "RR",
  "private-room-vip-1": "VIPS",
  "private-room-vip-2": "VIPL",
};

type ScheduleReservation = {
  id: string;
  operatingDate: string;
  eventId: string | number;
  eventName: string;
  resourceId: string;
  resourceName: string;
  resourceCategory: string;
  startAt: string;
  endAt: string;
  source: string;
  needsReview?: boolean;
  updatedAt?: string;
};

type SchedulePayload = {
  from: string;
  to: string;
  timeZone: string;
  reservationCount: number;
  reservations: ScheduleReservation[];
};

type CachedSchedule = {
  sourceSnapshots: ScheduleSourceSnapshot[];
  fetchedAt: number;
  reservations: Reservation[];
};

export type ImportedScheduleResult = {
  sourceSnapshots?: ScheduleSourceSnapshot[];
  reservations: Reservation[];
  health: "fresh" | "stale" | "unconfigured";
  fetchedAt: string | null;
};

const scheduleCache = new Map<string, CachedSchedule>();
const scheduleRequests = new Map<string, Promise<ImportedScheduleResult>>();

function isIsoDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function rangeDayCount(from: string, to: string): number {
  return (
    Math.floor(
      (Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) /
        86_400_000,
    ) + 1
  );
}

function validateRange(from: string, to: string): void {
  if (!isIsoDay(from) || !isIsoDay(to) || from > to) {
    throw new Error("Invalid entertainment schedule date range");
  }

  if (rangeDayCount(from, to) > MAX_TOTAL_RANGE_DAYS) {
    throw new Error(
      `Entertainment schedule range cannot exceed ${MAX_TOTAL_RANGE_DAYS} days`,
    );
  }
}

function addUtcDays(dayIso: string, days: number): string {
  const date = new Date(`${dayIso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function entertainmentScheduleChunks(
  from: string,
  to: string,
): Array<{ from: string; to: string }> {
  validateRange(from, to);
  const chunks: Array<{ from: string; to: string }> = [];
  let cursor = from;
  while (cursor <= to) {
    const candidateEnd = addUtcDays(cursor, MAX_CHUNK_DAYS - 1);
    const chunkEnd = candidateEnd < to ? candidateEnd : to;
    chunks.push({ from: cursor, to: chunkEnd });
    cursor = addUtcDays(chunkEnd, 1);
  }
  return chunks;
}

function normalizedScheduleLabel(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function isBigShowReservation(row: ScheduleReservation): boolean {
  if (row.resourceId === BIG_SHOW_RESOURCE_ID) return true;
  const resourceName = normalizedScheduleLabel(row.resourceName ?? "");
  const category = normalizedScheduleLabel(row.resourceCategory ?? "");
  return (
    (resourceName === "big show" || resourceName === "the big show") &&
    category.includes("private room")
  );
}

function scheduleResources(row: ScheduleReservation) {
  if (isBigShowReservation(row)) return BIG_SHOW_KARAOKE_RESOURCES;
  const resourceCode = RESOURCE_CODE_BY_SCHEDULE_ID[row.resourceId];
  const resource = resourceCode ? resourceByCode(resourceCode) : undefined;
  return resource ? [resource] : [];
}

function mapScheduleReservation(row: ScheduleReservation): Reservation[] {
  const resources = scheduleResources(row);
  if (resources.length === 0) return [];

  const startsAt = parseISO(row.startAt);
  const endsAt = parseISO(row.endAt);
  const durationMinutes = differenceInMinutes(endsAt, startsAt);
  if (
    !row.id ||
    Number.isNaN(startsAt.getTime()) ||
    Number.isNaN(endsAt.getTime()) ||
    durationMinutes <= 0
  ) {
    return [];
  }

  const updatedAt = row.updatedAt || new Date().toISOString();
  const bigShow = isBigShowReservation(row);
  const bigShowNote = bigShow ? " Big Show reserves all karaoke rooms." : "";

  return resources.map((resource) => ({
    id: `${IMPORTED_ID_PREFIX}${row.id}${bigShow ? `-${resource.code}` : ""}`,
    confirmationCode: `EVENT-${row.eventId}`,
    reservationToken: null,
    resourceCode: resource.code,
    resourceName: resource.name,
    bookingType: resource.bookingType,
    guestName: row.eventName?.trim() || "Private event",
    guestEmail: null,
    guestPhone: null,
    partySize: 1,
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
    durationMinutes,
    priceCents: 0,
    paymentStatus: "paid",
    status: "confirmed",
    notes: `Tripleseat / Event Host reservation.${bigShowNote}`,
    enteredByEmployeeName: null,
    gotabReference: null,
    gotabTabUuid: null,
    gotabDepositTabUuid: null,
    gotabLastSyncAt: null,
    gotabSyncStatus: "external_schedule",
    vipAddon: null,
    vipBookingKind: resource.bookingType === "vip" ? "event" : null,
    createdAt: updatedAt,
    updatedAt,
  }));
}

function parsePayload(value: unknown): Reservation[] {
  if (!value || typeof value !== "object") {
    throw new Error("Entertainment schedule returned an invalid payload");
  }

  const payload = value as Partial<SchedulePayload>;
  if (!Array.isArray(payload.reservations)) {
    throw new Error("Entertainment schedule did not include reservations");
  }

  const mapped = payload.reservations
    .flatMap((row) => mapScheduleReservation(row));
  const byId = new Map(mapped.map((row) => [row.id, row]));
  return sortReservations([...byId.values()]);
}

export function isImportedScheduleReservation(id: string): boolean {
  return id.startsWith(IMPORTED_ID_PREFIX);
}

export function mergeImportedReservations(
  local: Reservation[],
  imported: Reservation[],
): Reservation[] {
  return mergeScheduleReservations(local, imported);
}

async function getImportedScheduleChunk(
  from: string,
  to: string,
  forceRefresh = false,
): Promise<ImportedScheduleResult> {
  const endpoint = process.env.ENTERTAINMENT_SCHEDULE_API_URL?.trim();
  const token = process.env.ENTERTAINMENT_SCHEDULE_API_TOKEN?.trim();
  if (!endpoint || !token) {
    return { reservations: [], health: "unconfigured", fetchedAt: null };
  }

  const key = `${endpoint}|${from}:${to}`;
  const cached = scheduleCache.get(key);
  const pending = scheduleRequests.get(key);
  if (pending) return pending;
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < FRESH_FOR_MS) {
    return {
      reservations: cached.reservations,
      sourceSnapshots: cached.sourceSnapshots,
      health: "fresh",
      fetchedAt: new Date(cached.fetchedAt).toISOString(),
    };
  }

  const request = (async (): Promise<ImportedScheduleResult> => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    try {
      const url = new URL(endpoint);
      url.searchParams.set("from", from);
      url.searchParams.set("to", to);
      if (process.env.ENTERTAINMENT_INTERVAL_EVIDENCE === "true") url.searchParams.set("coverage", "interval");
      const response = await fetch(url, {
        cache: "no-store",
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Entertainment schedule request failed (${response.status})`);
      }

      const payload: unknown = await response.json();
      const reservations = parsePayload(payload);
      const evidence = captureScheduleEvidence(payload);
      const sourceSnapshots = evidence ? [evidence] : [];
      const fetchedAt = Date.now();
      scheduleCache.set(key, { fetchedAt, reservations, sourceSnapshots });
      return {
        reservations,
        sourceSnapshots,
        health: "fresh",
        fetchedAt: new Date(fetchedAt).toISOString(),
      };
    } catch (error) {
      if (cached) {
        return {
          reservations: cached.reservations,
          sourceSnapshots: cached.sourceSnapshots,
          health: "stale",
          fetchedAt: new Date(cached.fetchedAt).toISOString(),
        };
      }
      const message = error instanceof Error ? error.message : "Unknown error";
      throw new Error(`Entertainment schedule is unavailable: ${message}`);
    } finally {
      clearTimeout(timeout);
    }
  })();
  scheduleRequests.set(key, request);
  try {
    return await request;
  } finally {
    if (scheduleRequests.get(key) === request) scheduleRequests.delete(key);
  }
}

export async function getImportedSchedule(
  from: string,
  to: string,
  options?: { forceRefresh?: boolean; requireFresh?: boolean },
): Promise<ImportedScheduleResult> {
  const chunks = entertainmentScheduleChunks(from, to);
  const results = await Promise.all(
    chunks.map((chunk) => getImportedScheduleChunk(chunk.from, chunk.to, options?.forceRefresh || options?.requireFresh)),
  );
  const byId = new Map(
    results.flatMap((result) => result.reservations).map((row) => [row.id, row]),
  );
  const fetchedTimes = results
    .map((result) => result.fetchedAt)
    .filter((value): value is string => Boolean(value))
    .sort();
  const health = results.some((result) => result.health === "stale")
    ? "stale"
    : results.every((result) => result.health === "unconfigured")
      ? "unconfigured"
      : "fresh";

  if (options?.requireFresh && (health === "stale" || (health === "unconfigured" && process.env.NODE_ENV === "production"))) {
    throw new Error("Entertainment schedule is unavailable: the current EventHost schedule could not be verified. Please refresh and try again before changing or booking a room.");
  }

  return {
    reservations: sortReservations([...byId.values()]),
    sourceSnapshots: results.flatMap((result) => result.sourceSnapshots ?? []),
    health,
    fetchedAt: fetchedTimes[0] ?? null,
  };
}
