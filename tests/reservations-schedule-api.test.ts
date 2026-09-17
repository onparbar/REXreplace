import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { GET } from "@/app/api/reservations/route";
import { reservation } from "./support/reservation";
import { mergeScheduleReservations } from "@/lib/entertainment-schedule/reconcile";

const dependencies = vi.hoisted(() => ({ allowed: true, local: vi.fn(), schedule: vi.fn() }));
vi.mock("@/lib/staff-request", () => ({
  requireStaffApi: async () => dependencies.allowed ? null : NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
}));
vi.mock("@/lib/supabase/env", () => ({ isSupabaseConfigured: () => true }));
vi.mock("@/lib/supabase/reservation-queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/supabase/reservation-queries")>()),
  fetchReservationsForVenueDay: dependencies.local,
}));
vi.mock("@/lib/entertainment-schedule/client", () => ({
  getImportedSchedule: dependencies.schedule,
  mergeImportedReservations: (local: ReturnType<typeof reservation>[], imported: ReturnType<typeof reservation>[]) => mergeScheduleReservations(local, imported),
}));

beforeEach(() => {
  vi.resetAllMocks(); dependencies.allowed = true;
  dependencies.local.mockResolvedValue([]);
  dependencies.schedule.mockResolvedValue({ reservations: [], health: "fresh", fetchedAt: "2026-09-17T17:00:00Z" });
});
function request(params = "day=2026-09-17") { return new NextRequest(`https://onparbookings.com/api/reservations?${params}`); }

describe("staff calendar EventHost API", () => {
  it("checks staff authentication before reading either schedule", async () => {
    dependencies.allowed = false;
    expect((await GET(request())).status).toBe(401);
    expect(dependencies.local).not.toHaveBeenCalled();
    expect(dependencies.schedule).not.toHaveBeenCalled();
  });

  it("honors forced refresh, reports source freshness, and does not cache the response", async () => {
    const result = await GET(request("day=2026-09-17&refreshSchedule=1"));
    expect(dependencies.schedule).toHaveBeenCalledWith("2026-09-17", "2026-09-17", { forceRefresh: true });
    expect(result.headers.get("Cache-Control")).toBe("no-store");
    expect(await result.json()).toMatchObject({ scheduleHealth: "fresh", scheduleFetchedAt: "2026-09-17T17:00:00Z" });
  });

  it("keeps current upstream times alongside different staff times and real paid customers", async () => {
    const copy = reservation({ guestName: "Company", gotabSyncStatus: "staff_event_booking" });
    const event = { ...copy, id: "tripleseat-event", gotabSyncStatus: "external_schedule", endsAt: "2026-08-16T00:00:00Z" };
    const customer = reservation({ id: "paid-customer", guestName: "Guest", gotabTabUuid: "paid-tab" });
    dependencies.local.mockResolvedValue([copy, customer]);
    dependencies.schedule.mockResolvedValue({ reservations: [event], health: "fresh", fetchedAt: "2026-09-17T17:00:00Z" });
    const body = await (await GET(request())).json();
    expect(body.reservations).toHaveLength(3);
    expect(body.reservations.find((row: { id: string }) => row.id === event.id).endsAt).toBe(event.endsAt);
    expect(body.reservations.find((row: { id: string }) => row.id === customer.id).gotabTabUuid).toBe("paid-tab");
  });

  it("does not claim the remaining staff blocks are a fresh EventHost schedule after an outage", async () => {
    dependencies.local.mockResolvedValue([reservation()]);
    dependencies.schedule.mockRejectedValue(new Error("Upstream unavailable"));
    const response = await GET(request());
    expect(await response.json()).toMatchObject({ scheduleHealth: "unavailable", scheduleFetchedAt: null });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});
