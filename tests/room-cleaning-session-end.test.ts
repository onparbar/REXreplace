import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReservationRow, SingaRow } from "@/lib/reservations/map";
import type { Reservation } from "@/lib/types/reservation";
import { reservation } from "./support/reservation";

const state = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[], sessions: [] as Record<string, unknown>[],
  events: [] as Record<string, unknown>[], imported: [] as Reservation[], writes: 0, sessionError: false,
}));
vi.mock("@/lib/supabase/env", () => ({ isSupabaseConfigured: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({
  from: (table: string) => {
    const filters: Array<(row: Record<string, unknown>) => boolean> = [];
    const orders: Array<{ field: string; ascending: boolean }> = [];
    let operation = "select", patch: Record<string, unknown> = {}, start = 0, end = Infinity;
    const q = {
      select: () => q,
      eq: (field: string, value: unknown) => { filters.push(row => row[field] === value); return q; },
      in: (field: string, values: unknown[]) => { filters.push(row => values.includes(row[field])); return q; },
      is: (field: string, value: unknown) => { filters.push(row => (row[field] ?? null) === value); return q; },
      gte: (field: string, value: string) => { filters.push(row => String(row[field]) >= value); return q; },
      lte: (field: string, value: string) => { filters.push(row => String(row[field]) <= value); return q; },
      order: (field: string, options: { ascending: boolean }) => { orders.push({ field, ...options }); return q; },
      range: (from: number, to: number) => { start = from; end = to + 1; return q; },
      limit: (limit: number) => { end = limit; return q; },
      update: (value: Record<string, unknown>) => { operation = "update"; patch = value; return q; },
      upsert: (value: Record<string, unknown>) => { operation = "upsert"; patch = value; return q; },
      then: (resolve: (result: { data: Record<string, unknown>[]; error: { message: string } | null }) => unknown) => {
        if (table === "singa_sessions" && state.sessionError) return resolve({ data: [], error: { message: "Stored sessions unavailable" } });
        const rows = table === "reservations" ? state.rows : table === "singa_sessions" ? state.sessions : state.events;
        if (operation !== "select") {
          if (table !== "gotab_webhook_events") throw new Error("Cleaning detection must not write booking/session records");
          if (operation === "upsert") {
            state.writes++;
            const old = rows.find(row => row.id === patch.id);
            if (old) Object.assign(old, patch); else rows.push({ created_at: "2026-10-30T20:15:30.000Z", ...patch });
          } else for (const row of rows.filter(row => filters.every(filter => filter(row)))) Object.assign(row, patch);
        }
        const data = rows.filter(row => filters.every(filter => filter(row))).sort((a, b) => {
          for (const order of orders) {
            const comparison = String(a[order.field] ?? "").localeCompare(String(b[order.field] ?? ""));
            if (comparison) return order.ascending ? comparison : -comparison;
          }
          return 0;
        }).slice(start, end);
        return resolve({ data, error: null });
      },
    };
    return q;
  },
}) }));
vi.mock("@/lib/entertainment-schedule/client", async () => ({
  getImportedSchedule: async () => ({ reservations: state.imported }),
  mergeImportedReservations: (await import("@/lib/entertainment-schedule/reconcile")).mergeScheduleReservations,
}));

import { listRoomCleaningAlerts } from "@/lib/room-cleaning";

const bookingId = "00000000-0000-4000-8000-000000000001";
const now = new Date("2026-10-30T20:15:30.000Z");
const actualEnd = "2026-10-30T20:15:00.000Z";
function booking(patch: Partial<ReservationRow> = {}): ReservationRow {
  return {
    id: bookingId, confirmation_code: "DI-1234567", resource_code: "DI", booking_type: "karaoke",
    guest_name: "Private Guest", guest_email: null, guest_phone: null, party_size: 4,
    starts_at: "2026-10-30T19:00:00.000Z", ends_at: "2026-10-30T22:00:00.000Z", duration_minutes: 180,
    price_cents: 7900, payment_status: "paid", status: "completed", notes: null,
    gotab_reference: null, reservation_token: "private-token", gotab_tab_uuid: null, gotab_deposit_tab_uuid: null,
    gotab_last_sync_at: null, gotab_sync_status: null, created_at: "2026-10-29T12:00:00.000Z", updated_at: actualEnd,
    ...patch,
  };
}
function session(patch: Partial<SingaRow> = {}): SingaRow {
  return {
    id: "00000000-0000-4000-8000-000000000011", reservation_id: bookingId, session_code: "ENDED",
    duration_minutes: 75, activated_at: "2026-10-30T19:00:00.000Z", expires_at: actualEnd,
    created_at: "2026-10-30T19:00:00.000Z", ...patch,
  };
}
beforeEach(() => {
  state.rows = [booking()]; state.sessions = [session()]; state.events = []; state.imported = []; state.writes = 0; state.sessionError = false;
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Unexpected external provider request")));
});
afterEach(() => vi.unstubAllGlobals());

it("derives an immediate cleaning reset from manual session end without changing the paid booking", async () => {
  const original = structuredClone(state.rows[0]);
  state.imported = [reservation({ id: "tripleseat-other-room", resourceCode: "GR", startsAt: "2026-10-30T20:00:00.000Z", endsAt: "2026-10-30T23:00:00.000Z" })];
  const alerts = await listRoomCleaningAlerts(now);
  expect(alerts).toHaveLength(1);
  expect(alerts[0]).toMatchObject({ sourceReservationId: bookingId, endedAt: actualEnd, deadlineAt: "2026-10-30T20:35:00.000Z" });
  expect(state.rows[0]).toEqual(original);
  expect(fetch).not.toHaveBeenCalled();
  await listRoomCleaningAlerts(new Date("2026-10-30T22:00:01.000Z"));
  expect(state.writes).toBe(1);
});

it("does not reissue an already cleaned manual-end alert at the original paid end time", async () => {
  await listRoomCleaningAlerts(now);
  state.events[0].processed_at = "2026-10-30T20:25:00.000Z";
  expect(await listRoomCleaningAlerts(new Date("2026-10-30T22:00:01.000Z"))).toEqual([]);
  expect(state.writes).toBe(1);
});

it("uses the newest restart/extension, clears the old reset, and alerts only at the new timer end", async () => {
  await listRoomCleaningAlerts(now);
  state.rows[0].status = "checked_in";
  state.sessions.push(session({ id: "00000000-0000-4000-8000-000000000012", session_code: "STAFF:current",
    activated_at: "2026-10-30T20:20:00.000Z", created_at: "2026-10-30T20:20:00.000Z", expires_at: "2026-10-30T23:00:00.000Z" }));
  expect(await listRoomCleaningAlerts(new Date("2026-10-30T20:21:00.000Z"))).toEqual([]);
  expect(state.events[0].processed_at).not.toBeNull();
  expect(await listRoomCleaningAlerts(new Date("2026-10-30T22:00:01.000Z"))).toEqual([]);
  const alerts = await listRoomCleaningAlerts(new Date("2026-10-30T23:00:01.000Z"));
  expect(alerts).toHaveLength(1);
  expect(alerts[0].endedAt).toBe("2026-10-30T23:00:00.000Z");
  expect(state.rows[0].ends_at).toBe("2026-10-30T22:00:00.000Z");
  expect(state.writes).toBe(2);
});

it("loads a rescheduled future source to resolve its old alert and ignores the previous window's ENDED session", async () => {
  await listRoomCleaningAlerts(now);
  Object.assign(state.rows[0], { status: "confirmed", starts_at: "2026-10-31T21:00:00.000Z", ends_at: "2026-10-31T22:00:00.000Z" });
  expect(await listRoomCleaningAlerts(new Date("2026-10-30T20:21:00.000Z"))).toEqual([]);
  expect(state.events[0].processing_error).toBe("superseded_by_reservation_extension");
  expect(await listRoomCleaningAlerts(new Date("2026-10-30T22:00:01.000Z"))).toEqual([]);
  expect(state.writes).toBe(1);
});

it("suppresses obsolete room alerts when a newer booking is currently using that room", async () => {
  await listRoomCleaningAlerts(now);
  const nextId = "00000000-0000-4000-8000-000000000002";
  state.rows.push(booking({ id: nextId, status: "checked_in", starts_at: "2026-10-30T20:20:00.000Z", ends_at: "2026-10-30T23:00:00.000Z" }));
  state.sessions.push(session({ id: "00000000-0000-4000-8000-000000000012", reservation_id: nextId,
    session_code: "STAFF:new-room-use", activated_at: "2026-10-30T20:20:00.000Z", created_at: "2026-10-30T20:20:00.000Z", expires_at: "2026-10-30T23:05:00.000Z" }));
  expect(await listRoomCleaningAlerts(new Date("2026-10-30T20:21:00.000Z"))).toEqual([]);
  expect(state.events[0].processing_error).toBe("superseded_by_live_room_session");
  expect(await listRoomCleaningAlerts(new Date("2026-10-30T22:00:01.000Z"))).toEqual([]);
});

it("detects a manual stop during the permitted early check-in window", async () => {
  state.rows = [booking({ starts_at: "2026-10-30T20:20:00.000Z" })];
  state.sessions = [session({ activated_at: "2026-10-30T20:15:00.000Z", expires_at: "2026-10-30T20:16:00.000Z" })];
  const alerts = await listRoomCleaningAlerts(new Date("2026-10-30T20:16:01.000Z"));
  expect(alerts).toHaveLength(1);
  expect(alerts[0].endedAt).toBe("2026-10-30T20:16:00.000Z");
});

it("fails closed when stored session state is unavailable instead of issuing an incorrect scheduled-end alert", async () => {
  state.sessionError = true;
  await expect(listRoomCleaningAlerts(new Date("2026-10-30T22:00:01.000Z"))).rejects.toThrow("Stored sessions unavailable");
  expect(state.writes).toBe(0);
  expect(fetch).not.toHaveBeenCalled();
});
