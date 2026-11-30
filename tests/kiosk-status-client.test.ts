import { afterEach, expect, it, vi } from "vitest";
import { createKioskStatusClient } from "@/lib/booking/kiosk-status-client";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function setup() {
  const onLookup = vi.fn();
  const onError = vi.fn();
  const client = createKioskStatusClient("3305550100", onLookup, onError);
  return { client, onLookup, onError };
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it("serializes polls so an older dirty response cannot arrive after the fresh clean response", async () => {
  const old = deferred<Response>();
  const dirty = { id: "royal", needsCleaning: true, canCheckIn: false };
  const clean = { ...dirty, needsCleaning: false, canCheckIn: true };
  const fetch = vi.fn().mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce(Response.json({ matches: [clean] }));
  vi.stubGlobal("fetch", fetch);
  const { client, onLookup } = setup();
  const first = client.refresh();
  await client.refresh();
  expect(fetch).toHaveBeenCalledTimes(1);
  old.resolve(Response.json({ matches: [dirty] }));
  await first;
  await client.refresh();
  expect(onLookup.mock.calls.map(([value]) => value.matches[0].needsCleaning)).toEqual([true, false]);
  expect(fetch.mock.calls[0][1]).toMatchObject({ cache: "no-store", method: "POST" });
});

it("releases a hung request after ten seconds, reports stale status, and recovers on the next poll", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn().mockImplementationOnce((_url, init: RequestInit) => new Promise((_resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(new Error("Aborted")));
  })).mockResolvedValueOnce(Response.json({ matches: [{ needsCleaning: false, canCheckIn: true }] }));
  vi.stubGlobal("fetch", fetch);
  const { client, onLookup, onError } = setup();
  const hung = client.refresh();
  await vi.advanceTimersByTimeAsync(10_000);
  await hung;
  expect(onLookup).not.toHaveBeenCalled();
  expect(onError).toHaveBeenLastCalledWith(expect.stringContaining("could not refresh"));
  await client.refresh();
  expect(onLookup).toHaveBeenCalledTimes(1);
  expect(onError).toHaveBeenLastCalledWith(null);
});

it.each([429, 504])("does not silently retain a dirty status on HTTP %s; retries can recover", async (status) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response("Unavailable", { status }))
    .mockResolvedValueOnce(Response.json({ matches: [] })));
  const { client, onLookup, onError } = setup();
  await client.refresh();
  expect(onLookup).not.toHaveBeenCalled();
  expect(onError).toHaveBeenLastCalledWith(expect.any(String));
  await client.refresh();
  expect(onLookup).toHaveBeenCalledWith({ contact: "3305550100", matches: [] });
  expect(onError).toHaveBeenLastCalledWith(null);
});

it("rejects malformed status without treating the room as clean", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ok: true })));
  const { client, onLookup, onError } = setup();
  await client.refresh();
  expect(onLookup).not.toHaveBeenCalled();
  expect(onError).toHaveBeenCalledWith(expect.any(String));
});

it("discards in-flight responses when the guest goes back, changes number, or starts the room", async () => {
  const old = deferred<Response>();
  const fetch = vi.fn().mockReturnValue(old.promise);
  vi.stubGlobal("fetch", fetch);
  const { client, onLookup, onError } = setup();
  const pending = client.refresh();
  client.dispose();
  old.resolve(Response.json({ matches: [{ needsCleaning: true }] }));
  await pending;
  await client.refresh();
  expect(onLookup).not.toHaveBeenCalled();
  expect(onError).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(1);
});
