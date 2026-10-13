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
  it("preserves original source evidence through cache hits and failed refreshes", async () => {
    const { getImportedSchedule, fetchMock, row } = await setup();
    const evidence = { version: 2, sourceReadCompletedAt: "2026-09-17T10:00:00Z", receiptId: "original-receipt" };
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ from: "2026-09-17", to: "2026-09-17",
      timeZone: "America/New_York", reservationCount: 1, reservations: [row], evidence }) });
    const first = await getImportedSchedule("2026-09-17", "2026-09-17");
    expect(first.sourceSnapshots?.[0].evidence).toEqual(evidence);
    expect((await getImportedSchedule("2026-09-17", "2026-09-17")).sourceSnapshots).toEqual(first.sourceSnapshots);
    fetchMock.mockRejectedValue(new Error("offline"));
    expect((await getImportedSchedule("2026-09-17", "2026-09-17", { forceRefresh: true })).sourceSnapshots).toEqual(first.sourceSnapshots);
  });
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

  it("does not expose EventHost review flags in staff-facing reservation notes", async () => {
    const { getImportedSchedule, fetchMock, response, row } = await setup();
    fetchMock.mockResolvedValue(response([{ ...row, needsReview: true }]));

    const result = await getImportedSchedule("2026-09-17", "2026-09-17");

    expect(result.reservations[0].notes).toBe(
      "Tripleseat / Event Host reservation.",
    );
    expect(result.reservations[0].notes?.toLowerCase()).not.toContain("review");
  });

  it("expands The Big Show into every karaoke room without blocking either VIP section", async () => {
    const { getImportedSchedule, fetchMock, response, row } = await setup();
    fetchMock.mockResolvedValue(response([{
      ...row,
      id: "big-show",
      eventName: "Lexis Nexis",
      resourceId: "private-room-big-show",
      resourceName: "The Big Show",
      resourceCategory: "private-rooms",
      startAt: "2026-12-16T20:00:00Z",
      endAt: "2026-12-16T23:00:00Z",
    }]));

    const result = await getImportedSchedule("2026-12-16", "2026-12-16");
    expect(result.reservations.map((reservation) => reservation.resourceCode)).toEqual([
      "DI",
      "GR",
      "OR",
      "P",
      "RR",
    ]);
    expect(new Set(result.reservations.map((reservation) => reservation.id)).size).toBe(5);
    expect(result.reservations.every((reservation) =>
      reservation.bookingType === "karaoke" &&
      reservation.notes?.includes("Big Show reserves all karaoke rooms") === true
    )).toBe(true);
    expect(result.reservations.some((reservation) =>
      reservation.resourceCode === "VIPL" || reservation.resourceCode === "VIPS"
    )).toBe(false);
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

  it("always validates writes against a new source response, even within the cache lifetime", async () => {
    const { getImportedSchedule, fetchMock, row, response } = await setup();
    await getImportedSchedule("2026-09-17", "2026-09-17");
    fetchMock.mockResolvedValue(response([{ ...row, startAt: "2026-09-17T20:00:00Z" }]));
    expect((await getImportedSchedule("2026-09-17", "2026-09-17", { requireFresh: true })).reservations[0].startsAt).toBe("2026-09-17T20:00:00.000Z");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("allows stale data for display but refuses it for booking writes", async () => {
    const { getImportedSchedule, fetchMock } = await setup();
    await getImportedSchedule("2026-09-17", "2026-09-17");
    fetchMock.mockRejectedValue(new Error("Source down"));
    await expect(getImportedSchedule("2026-09-17", "2026-09-17", { requireFresh: true })).rejects.toThrow("could not be verified");
    expect((await getImportedSchedule("2026-09-17", "2026-09-17", { forceRefresh: true })).health).toBe("stale");
  });

  it("fails closed in production when the EventHost configuration is missing", async () => {
    const { getImportedSchedule } = await setup();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ENTERTAINMENT_SCHEDULE_API_TOKEN", "");
    await expect(getImportedSchedule("2026-09-17", "2026-09-17", { requireFresh: true })).rejects.toThrow("could not be verified");
  });
});
