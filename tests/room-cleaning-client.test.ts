import { afterEach, expect, it, vi } from "vitest";
import { createRoomCleaningClient, type RoomCleaningState } from "@/lib/room-cleaning-client";
import type { RoomCleaningAlert } from "@/lib/room-cleaning-shared";

function alert(patch: Partial<RoomCleaningAlert> = {}): RoomCleaningAlert {
  return {
    id: "alert-current", sourceReservationId: "booking-1", resourceCode: "DI",
    resourceName: "Disco Inferno", endedAt: "2026-11-13T20:00:00.000Z",
    deadlineAt: "2026-11-13T20:20:00.000Z", guestReadyAt: null,
    guestReservationId: null, ...patch,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function setup() {
  let state: RoomCleaningState = { alerts: [], busyId: null, error: null };
  const client = createRoomCleaningClient((next) => { state = next; });
  return { client, state: () => state };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("clears the confirmed room immediately, retains newer turnovers and other rooms, and does not await another GET", async () => {
  const current = alert();
  const older = alert({ id: "older", endedAt: "2026-11-13T19:00:00.000Z" });
  const newer = alert({ id: "newer", endedAt: "2026-11-13T21:00:00.000Z" });
  const otherRoom = alert({ id: "other-room", resourceCode: "GR" });
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ alerts: [older, current, newer, otherRoom] }))
    .mockResolvedValueOnce(Response.json({ ok: true }));
  vi.stubGlobal("fetch", fetch);
  const { client, state } = setup();
  await client.load();
  await client.markCleaned(current.id);
  expect(state()).toMatchObject({ alerts: [newer, otherRoom], busyId: null, error: null });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[1][1]).toMatchObject({ method: "DELETE" });
});

it("does not restore a cleaned room when polls from before or during its save finish afterward", async () => {
  const current = alert();
  const before = deferred<Response>();
  const during = deferred<Response>();
  const save = deferred<Response>();
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ alerts: [current] }))
    .mockReturnValueOnce(before.promise)
    .mockReturnValueOnce(save.promise)
    .mockReturnValueOnce(during.promise)
    .mockResolvedValueOnce(Response.json({ alerts: [alert({ id: "new-turnover", endedAt: "2026-11-13T22:00:00.000Z" })] }));
  vi.stubGlobal("fetch", fetch);
  const { client, state } = setup();
  await client.load();
  const beforePoll = client.load();
  const cleaning = client.markCleaned(current.id);
  before.resolve(Response.json({ alerts: [current] }));
  await beforePoll;
  const duringPoll = client.load();
  expect(state().busyId).toBe(current.id);
  save.resolve(Response.json({ ok: true }));
  await cleaning;
  expect(state()).toMatchObject({ alerts: [], busyId: null });
  during.resolve(Response.json({ alerts: [current] }));
  await duringPoll;
  expect(state().alerts).toEqual([]);
  await client.load();
  expect(state().alerts.map((row) => row.id)).toEqual(["new-turnover"]);
});

it("shows the server's error and preserves the room for a retry", async () => {
  const current = alert();
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ alerts: [current] }))
    .mockResolvedValueOnce(Response.json({ error: "Room cleaning alert changed. Refresh and try again." }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ ok: true }));
  vi.stubGlobal("fetch", fetch);
  const { client, state } = setup();
  await client.load();
  await client.markCleaned(current.id);
  expect(state()).toEqual({ alerts: [current], busyId: null, error: "Room cleaning alert changed. Refresh and try again." });
  await client.markCleaned(current.id);
  expect(state()).toEqual({ alerts: [], busyId: null, error: null });
});

it("keeps the room actionable after a gateway returns an HTML error", async () => {
  const current = alert();
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(Response.json({ alerts: [current] }))
    .mockResolvedValueOnce(new Response("<html>Unavailable</html>", { status: 502 })));
  const { client, state } = setup();
  await client.load();
  await client.markCleaned(current.id);
  expect(state()).toEqual({ alerts: [current], busyId: null, error: "Could not record room cleaning. Refresh and try again." });
});

it("bounds a stalled save and prevents duplicate requests while it is pending", async () => {
  vi.useFakeTimers();
  const current = alert();
  let signal: AbortSignal | undefined;
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ alerts: [current] }))
    .mockImplementationOnce((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      signal = init.signal as AbortSignal;
      signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
    }));
  vi.stubGlobal("fetch", fetch);
  const { client, state } = setup();
  await client.load();
  const cleaning = client.markCleaned(current.id);
  await client.markCleaned(current.id);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(state().busyId).toBe(current.id);
  await vi.advanceTimersByTimeAsync(15_000);
  await cleaning;
  expect(signal?.aborted).toBe(true);
  expect(state()).toEqual({ alerts: [current], busyId: null, error: "Room cleaning timed out. Check the connection and try again." });
});

it("does not overlap polls or discard a response that takes longer than the polling interval", async () => {
  const pending = deferred<Response>();
  const fetch = vi.fn().mockReturnValueOnce(pending.promise);
  vi.stubGlobal("fetch", fetch);
  const { client, state } = setup();
  const firstPoll = client.load();
  await client.load();
  await client.load();
  expect(fetch).toHaveBeenCalledTimes(1);
  const current = alert();
  pending.resolve(Response.json({ alerts: [current] }));
  await firstPoll;
  expect(state().alerts).toEqual([current]);
});

it("releases a stalled poll after its timeout so a later poll can recover", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn().mockImplementationOnce((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
  })).mockResolvedValueOnce(Response.json({ alerts: [alert()] }));
  vi.stubGlobal("fetch", fetch);
  const { client, state } = setup();
  const stalled = client.load();
  await vi.advanceTimersByTimeAsync(15_000);
  await stalled;
  await client.load();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(state().alerts).toEqual([alert()]);
});
