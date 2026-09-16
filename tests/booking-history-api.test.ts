import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { GET } from "@/app/api/booking-history/route";
import { prepareRexHistoryImport, rexHistoryRowToReservation } from "@/lib/reservations/rex-history";
import { reservation } from "./support/reservation";
import { rexExportRecord, rexImportOptions } from "./support/rex-history";

const dependencies = vi.hoisted(() => ({
  allowed: true,
  archive: vi.fn(), operationalRex: vi.fn(), covered: vi.fn(),
  platform: vi.fn(), latest: vi.fn(), past: vi.fn(),
}));
vi.mock("@/lib/staff-request", () => ({
  requireStaffApi: async () => dependencies.allowed ? null : NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
}));
vi.mock("@/lib/supabase/env", () => ({ isSupabaseConfigured: () => true }));
vi.mock("@/lib/supabase/booking-history-queries", () => ({
  fetchArchivedRexNumbers: dependencies.covered,
  fetchOperationalRexHistory: dependencies.operationalRex,
  fetchPlatformHistoryInRange: dependencies.platform,
  fetchRexHistoryReservations: dependencies.archive,
}));
vi.mock("@/lib/supabase/reservation-queries", () => ({
  fetchLatestPaidReservation: dependencies.latest,
  fetchPastPaidReservations: dependencies.past,
}));

beforeEach(() => {
  vi.resetAllMocks();
  dependencies.allowed = true;
  for (const fn of [dependencies.archive, dependencies.operationalRex, dependencies.covered, dependencies.platform, dependencies.past]) fn.mockResolvedValue([]);
  dependencies.latest.mockResolvedValue(null);
});

function request(params: string) { return new NextRequest(`https://onparbookings.com/api/booking-history?${params}`); }

describe("staff-only archive history endpoint", () => {
  it("denies unauthenticated requests before querying any guest information", async () => {
    dependencies.allowed = false;
    const response = await GET(request("from=2023-01-01&to=2026-09-16"));
    expect(response.status).toBe(401);
    expect(dependencies.archive).not.toHaveBeenCalled();
    expect(dependencies.platform).not.toHaveBeenCalled();
  });

  it.each([
    "", "from=2024-02-30&to=2024-03-01", "from=2026-09-20&to=2026-09-10",
    "from=2023-01-01&to=2034-01-01", "from=invalid&to=2026-09-16",
  ])("rejects invalid date range %s", async (params) => {
    expect((await GET(request(params))).status).toBe(400);
    expect(dependencies.archive).not.toHaveBeenCalled();
  });

  it("includes REX history exactly once and leaves active platform payment evidence unchanged", async () => {
    const [row] = prepareRexHistoryImport([rexExportRecord()], rexImportOptions);
    const archived = rexHistoryRowToReservation(row);
    const original = reservation({ confirmationCode: "DI -1234567 ", gotabSyncStatus: "rex_imported", startsAt: archived.startsAt });
    const current = reservation({ id: "real", gotabTabUuid: "paid-tab", priceCents: 6224 });
    const event = reservation({ id: "event", gotabSyncStatus: "staff_event_booking" });
    dependencies.archive.mockResolvedValue([archived]);
    dependencies.operationalRex.mockResolvedValue([original]);
    dependencies.covered.mockResolvedValue([row.reservation_number]);
    dependencies.platform.mockResolvedValue([original, current, event]);
    dependencies.latest.mockResolvedValue(current);
    const response = await GET(request("from=2023-01-01&to=2026-09-16&dateBasis=created"));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body.reservations.map((r: { id: string }) => r.id)).toEqual(["real", archived.id]);
    expect(body.reservations[0].gotabTabUuid).toBe("paid-tab");
    expect(body.reservations[0].priceCents).toBe(6224);
    expect(body.latestReservation.id).toBe("real");
    expect(dependencies.archive).toHaveBeenCalledWith({ from: "2023-01-01", to: "2026-09-16", basis: "created" });
  });

  it("searches the archive alongside prior bookings, newest visit first", async () => {
    const [row] = prepareRexHistoryImport([rexExportRecord()], rexImportOptions);
    dependencies.archive.mockResolvedValue([rexHistoryRowToReservation(row)]);
    const current = reservation({ id: "new", endsAt: "2026-08-30T22:00:00Z", startsAt: "2026-08-30T21:00:00Z", guestPhone: "3305551234", gotabTabUuid: "real-tab" });
    dependencies.past.mockResolvedValue([current]);
    const response = await GET(request("pastSearch=3305551234"));
    const body = await response.json();
    expect(body.reservations.map((r: { id: string }) => r.id)).toEqual(["new", `rex-history:${row.reservation_number}`]);
    expect(dependencies.archive).toHaveBeenCalledWith({ search: "3305551234" });
    expect(dependencies.latest).not.toHaveBeenCalled();
  });

  it("does not fetch the archive for a too-short search", async () => {
    const response = await GET(request("pastSearch=A"));
    expect(await response.json()).toEqual({ reservations: [] });
    expect(dependencies.archive).not.toHaveBeenCalled();
  });

  it("fails visibly without exposing database or guest details when the archive is unavailable", async () => {
    dependencies.archive.mockRejectedValue(new Error("Secret database error"));
    const response = await GET(request("from=2023-01-01&to=2026-09-16"));
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("Secret database error");
  });
});
