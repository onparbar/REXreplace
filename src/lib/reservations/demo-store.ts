import { addMinutes, parseISO } from "date-fns";
import { RESOURCES } from "@/lib/constants";
import { displayBookingTotalCents } from "@/lib/pricing";
import { generateConfirmationCode, normalizeSingaCode } from "@/lib/reservations/codes";
import { loadDemoSnapshot, saveDemoSnapshot } from "@/lib/reservations/demo-persist";
import { operatingDayInVenue, reservationDayInVenue } from "@/lib/venue-time";
import type { Reservation, SingaSession } from "@/lib/types/reservation";
import { staffEventOverlapsVenueRange } from "./staff-event-time";

/** In-memory store when Supabase is not configured. Persisted to .data/ between restarts. */
const reservations = new Map<string, Reservation>();
const singaByReservation = new Map<string, SingaSession[]>();

function persistDemo() {
  saveDemoSnapshot(reservations, singaByReservation);
}

function seedDemo() {
  if (reservations.size > 0) return;

  const saved = loadDemoSnapshot();
  if (saved?.reservations.length) {
    for (const r of saved.reservations) {
      reservations.set(r.id, normalizeReservation(r));
    }
    for (const [id, sessions] of Object.entries(saved.singa)) {
      singaByReservation.set(id, sessions);
    }
    return;
  }

  const today = new Date();
  today.setHours(15, 15, 0, 0);
  const end = addMinutes(today, 195);
  const id = crypto.randomUUID();
  reservations.set(id, {
    id,
    confirmationCode: "DI-2284768",
    resourceCode: "DI",
    resourceName: "Disco Inferno",
    bookingType: "karaoke",
    guestName: "Cassie Johnson",
    guestEmail: null,
    guestPhone: null,
    partySize: 16,
    startsAt: today.toISOString(),
    endsAt: end.toISOString(),
    durationMinutes: 195,
    priceCents: 12675,
    paymentStatus: "paid",
    status: "confirmed",
    notes: null,
    enteredByEmployeeName: null,
    gotabReference: null,
    reservationToken: "DI-2284768",
    gotabTabUuid: null,
    gotabDepositTabUuid: null,
    gotabLastSyncAt: null,
    gotabSyncStatus: null,
    vipAddon: null,
    vipBookingKind: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  persistDemo();
}

seedDemo();

function normalizeReservation(r: Reservation): Reservation {
  return {
    ...r,
    vipAddon: r.vipAddon ?? null,
    vipBookingKind: r.vipBookingKind ?? null,
  };
}

export function demoListReservationsInRange(
  fromIso: string,
  toIso: string,
): Reservation[] {
  seedDemo();
  const from = fromIso.slice(0, 10);
  const to = toIso.slice(0, 10);
  return [...reservations.values()]
    .filter((r) => {
      const day = reservationDayInVenue(r.startsAt);
      return (day >= from && day <= to) || (r.gotabSyncStatus === "staff_event_booking" && staffEventOverlapsVenueRange(r.startsAt, r.endsAt, from, to));
    })
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

export function demoListAllReservations(): Reservation[] {
  seedDemo();
  return [...reservations.values()].sort((a, b) =>
    a.startsAt.localeCompare(b.startsAt),
  );
}

export function demoListReservations(dayIso?: string): Reservation[] {
  seedDemo();
  const list = [...reservations.values()];
  if (!dayIso) return list.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const day = dayIso.slice(0, 10);
  return list
    .filter((r) => reservationDayInVenue(r.startsAt) === day || (r.gotabSyncStatus === "staff_event_booking" && staffEventOverlapsVenueRange(r.startsAt, r.endsAt, day, day)))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

export function demoGetReservation(id: string): Reservation | null {
  return reservations.get(id) ?? null;
}

export function demoCreateReservation(input: {
  resourceCode: string;
  guestName: string;
  guestEmail?: string;
  guestPhone?: string;
  partySize: number;
  startsAt: string;
  durationMinutes: number;
  markPaid?: boolean;
  priceCents?: number;
  status?: Reservation["status"];
  paymentStatus?: Reservation["paymentStatus"];
  notes?: string | null;
  staffNotes?: string | null;
  enteredByEmployeeName?: string | null;
  vipAddon?: Reservation["vipAddon"];
  vipBookingKind?: Reservation["vipBookingKind"];
}): Reservation {
  const resource = RESOURCES.find((r) => r.code === input.resourceCode);
  if (!resource) throw new Error("Unknown room");

  const starts = new Date(input.startsAt);
  const ends = addMinutes(starts, input.durationMinutes);
  const priceCents = input.priceCents ?? displayBookingTotalCents(
    resource,
    operatingDayInVenue(starts.toISOString()),
    input.durationMinutes / 60,
  );

  const id = crypto.randomUUID();
  const confirmationCode = generateConfirmationCode(resource.code);
  const row: Reservation = {
    id,
    confirmationCode,
    reservationToken: confirmationCode,
    resourceCode: resource.code,
    resourceName: resource.name,
    bookingType: resource.bookingType,
    guestName: input.guestName,
    guestEmail: input.guestEmail ?? null,
    guestPhone: input.guestPhone ?? null,
    partySize: input.partySize,
    startsAt: starts.toISOString(),
    endsAt: ends.toISOString(),
    durationMinutes: input.durationMinutes,
    priceCents,
    paymentStatus:
      input.paymentStatus ?? (input.markPaid ? "paid" : "pending"),
    status:
      input.status ?? (input.markPaid ? "confirmed" : "pending_payment"),
    notes: input.notes ?? null,
    staffNotes: input.staffNotes ?? null,
    enteredByEmployeeName: input.enteredByEmployeeName ?? null,
    vipAddon: input.vipAddon ?? null,
    vipBookingKind: input.vipBookingKind ?? null,
    gotabReference: null,
    gotabTabUuid: null,
    gotabDepositTabUuid: null,
    gotabLastSyncAt: null,
    gotabSyncStatus: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  reservations.set(id, row);
  persistDemo();
  return row;
}

export function demoUpdateReservation(
  id: string,
  patch: Partial<Reservation>,
): Reservation | null {
  const existing = reservations.get(id);
  if (!existing) return null;
  const next = { ...existing, ...patch, updatedAt: new Date().toISOString() };
  reservations.set(id, next);
  persistDemo();
  return next;
}

export function demoDeleteReservation(id: string): boolean {
  const deleted = reservations.delete(id);
  singaByReservation.delete(id);
  if (deleted) persistDemo();
  return deleted;
}

export function demoListSinga(reservationId: string): SingaSession[] {
  return singaByReservation.get(reservationId) ?? [];
}

export function demoEndSingaSession(
  sessionId: string,
  reservationId: string,
): SingaSession {
  const list = singaByReservation.get(reservationId) ?? [];
  const idx = list.findIndex((s) => s.id === sessionId);
  if (idx === -1) throw new Error("Session not found");
  const now = new Date().toISOString();
  const ended: SingaSession = {
    ...list[idx],
    sessionCode: "ENDED",
    expiresAt: now,
  };
  list[idx] = ended;
  singaByReservation.set(reservationId, list);
  persistDemo();
  return ended;
}

export function demoUpdateSingaSession(
  sessionId: string,
  reservationId: string,
  patch: Partial<SingaSession>,
): SingaSession {
  const list = singaByReservation.get(reservationId) ?? [];
  const idx = list.findIndex((s) => s.id === sessionId);
  if (idx === -1) throw new Error("Session not found");
  const next: SingaSession = { ...list[idx], ...patch };
  list[idx] = next;
  singaByReservation.set(reservationId, list);
  persistDemo();
  return next;
}

export function demoListActiveRoomSessions(dayIso: string): import("@/lib/singa/session").RoomLiveSession[] {
  seedDemo();
  const now = new Date();
  const day = dayIso.slice(0, 10);
  const rooms: import("@/lib/singa/session").RoomLiveSession[] = [];

  for (const reservation of reservations.values()) {
    if (reservation.bookingType !== "karaoke") continue;
    if (reservationDayInVenue(reservation.startsAt) !== day) continue;
    if (reservation.status !== "checked_in") continue;

    const sessions = singaByReservation.get(reservation.id) ?? [];
    const latest = sessions[0];
    if (!latest) continue;
    if (latest.sessionCode === "ENDED") continue;
    if (parseISO(latest.expiresAt).getTime() <= now.getTime()) continue;
    const staffStarted =
      latest.sessionCode === "STAFF" ||
      latest.sessionCode.startsWith("STAFF:") ||
      reservation.guestName.startsWith("Room Deck - ");
    if (!staffStarted) continue;

    rooms.push({
      resourceCode: reservation.resourceCode,
      resourceName: reservation.resourceName,
      reservationId: reservation.id,
      guestName: reservation.guestName,
      sessionId: latest.id,
      sessionCode: latest.sessionCode,
      staffStarted,
      activatedAt: latest.activatedAt,
      expiresAt: latest.expiresAt,
      remainingSeconds: Math.max(
        0,
        Math.floor((parseISO(latest.expiresAt).getTime() - now.getTime()) / 1000),
      ),
      source: "reservation",
    });
  }

  return rooms.sort((a, b) => a.resourceCode.localeCompare(b.resourceCode));
}

export function demoActivateSinga(
  reservationId: string,
  durationMinutes: number,
  code?: string,
): SingaSession {
  const now = new Date();
  const session: SingaSession = {
    id: crypto.randomUUID(),
    reservationId,
    sessionCode:
      code?.trim() && normalizeSingaCode(code)
        ? normalizeSingaCode(code)!
        : code?.trim() || "STAFF",
    durationMinutes,
    activatedAt: now.toISOString(),
    expiresAt: addMinutes(now, durationMinutes).toISOString(),
    createdAt: now.toISOString(),
  };
  const list = singaByReservation.get(reservationId) ?? [];
  list.unshift(session);
  singaByReservation.set(reservationId, list);
  persistDemo();
  return session;
}
