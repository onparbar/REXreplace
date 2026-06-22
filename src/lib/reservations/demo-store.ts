import { addMinutes } from "date-fns";
import { RESOURCES } from "@/lib/constants";
import { generateConfirmationCode, normalizeSingaCode } from "@/lib/reservations/codes";
import { loadDemoSnapshot, saveDemoSnapshot } from "@/lib/reservations/demo-persist";
import { reservationDayInVenue } from "@/lib/venue-time";
import type { Reservation, SingaSession } from "@/lib/types/reservation";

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
    for (const r of saved.reservations) reservations.set(r.id, r);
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
    gotabReference: null,
    reservationToken: "DI-2284768",
    gotabTabUuid: null,
    gotabDepositTabUuid: null,
    gotabLastSyncAt: null,
    gotabSyncStatus: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  persistDemo();
}

seedDemo();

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
    .filter((r) => reservationDayInVenue(r.startsAt) === day)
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
}): Reservation {
  const resource = RESOURCES.find((r) => r.code === input.resourceCode);
  if (!resource) throw new Error("Unknown room");

  const starts = new Date(input.startsAt);
  const ends = addMinutes(starts, input.durationMinutes);
  const priceCents = Math.round(
    (resource.hourlyRateCents * input.durationMinutes) / 60,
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
    paymentStatus: input.markPaid ? "paid" : "pending",
    status: input.markPaid ? "confirmed" : "pending_payment",
    notes: null,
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

export function demoListSinga(reservationId: string): SingaSession[] {
  return singaByReservation.get(reservationId) ?? [];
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
