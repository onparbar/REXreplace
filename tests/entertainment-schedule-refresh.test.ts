import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

async function setup() {
  vi.resetModules();
  vi.stubEnv("ENTERTAINMENT_SCHEDULE_API_URL", "https://eventhost.example/api/schedule");
  vi.stubEnv("ENTERTAINMENT_SCHEDULE_API_TOKEN", "test-token");
  const row = { id: "event-room", eventId: "42", eventName: "Company", resourceId: "private-room-gem",
    startAt: "2026-09-17T21:00:00Z", endAt: "2026-09-18T00:00:00Z", source: "manual" };
  const response = (reservations: unknown[]) => ({ ok: true, json: async () => ({ reservations }) });
  const fetchMock = vi.fn().mockResolvedValue(response([row]));
  vi.stubGlobal("fetch", fetchMock);
  const client = await import("@/lib/entertainment-schedule/client");
  return { ...client, row, response, fetchMock };
}

describe("EventHost live refresh", () => {
  it("bypasses a fresh cache for staff refresh and then serves the changed source times", async () => {
    const { getImportedSchedule, fetchMock, response, row } = await setup();
    await getImportedSchedule("2026-09-17", "2026-09-17");
    await getImportedSchedule("2026-09-17", "2026-09-17");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockResolvedValue(response([{ ...row, endAt: "2026-09-17T23:00:00Z" }]));
    const refreshed = await getImportedSchedule("2026-09-17", "2026-09-17", { forceRefresh: true });
    expect(refreshed.reservations[0].endsAt).toBe("2026-09-17T23:00:00.000Z");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((await getImportedSchedule("2026-09-17", "2026-09-17")).reservations).toEqual(refreshed.reservations);
  });

  it("coalesces forced refreshes and polls instead of returning old cache while refresh runs", async () => {
    const { getImportedSchedule, fetchMock, response } = await setup();
    await getImportedSchedule("2026-09-17", "2026-09-17");
    let resolve!: (value: ReturnType<typeof response>) => void;
    fetchMock.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const forced = getImportedSchedule("2026-09-17", "2026-09-17", { forceRefresh: true });
    const poll = getImportedSchedule("2026-09-17", "2026-09-17");
    const burst = Array.from({ length: 25 }, () => getImportedSchedule("2026-09-17", "2026-09-17", { forceRefresh: true }));
    resolve(response([]));
    const results = await Promise.all([forced, poll, ...burst]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(results.every(result => result.reservations.length === 0)).toBe(true);
  });

  it("removes deleted and moved source blocks on the next refresh", async () => {
    const { getImportedSchedule, fetchMock, response, row } = await setup();
    await getImportedSchedule("2026-09-17", "2026-09-17");
    fetchMock.mockResolvedValue(response([{ ...row, resourceId: "private-room-ocean" }]));
    expect((await getImportedSchedule("2026-09-17", "2026-09-17", { forceRefresh: true })).reservations[0].resourceCode).toBe("OR");
    fetchMock.mockResolvedValue(response([]));
    expect((await getImportedSchedule("2026-09-17", "2026-09-17", { forceRefresh: true })).reservations).toEqual([]);
  });

  it("reports failures as stale instead of calling cached data current", async () => {
    const { getImportedSchedule, fetchMock } = await setup();
    const first = await getImportedSchedule("2026-09-17", "2026-09-17");
    fetchMock.mockRejectedValue(new Error("Source unavailable"));
    const result = await getImportedSchedule("2026-09-17", "2026-09-17", { forceRefresh: true });
    expect(result.health).toBe("stale");
    expect(result.fetchedAt).toBe(first.fetchedAt);
    expect(result.reservations).toEqual(first.reservations);
  });
});
