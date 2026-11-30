import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const state = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@/lib/staff-push/cleaning", () => ({ sendPendingCleaningPushes: state.send }));
import { POST } from "@/app/api/internal/cleaning-push/route";
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("requires the cron secret before generating or sending any room event", async () => {
  vi.stubEnv("STAFF_AUTH_SECRET", "synthetic-internal-secret");
  for (const value of [undefined, "wrong", "synthetic-internal-secret-extra"]) {
    const response = await POST(new NextRequest("https://onparbookings.com/api/internal/cleaning-push", {
      method: "POST", headers: value ? { "x-onpar-internal-secret": value } : {},
    }));
    expect(response.status).toBe(401);
  }
  expect(state.send).not.toHaveBeenCalled();
});
it("reports disabled configuration honestly, and failures remain visible/retryable", async () => {
  vi.stubEnv("STAFF_AUTH_SECRET", "synthetic-internal-secret");
  const request = () => new NextRequest("https://onparbookings.com/api/internal/cleaning-push", { method: "POST", headers: { "x-onpar-internal-secret": "synthetic-internal-secret" } });
  state.send.mockResolvedValue({ configured: false, sent: 0, failed: 0, skipped: 0, disabled: 0 });
  expect(await (await POST(request())).json()).toMatchObject({ ok: true, configured: false, sent: 0 });
  state.send.mockResolvedValue({ configured: true, sent: 1, failed: 1, skipped: 0, disabled: 0 });
  expect((await POST(request())).status).toBe(502);
  state.send.mockRejectedValue(new Error("private storage detail"));
  const response = await POST(request()); expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "Room alert delivery unavailable" });
});
it("dispatches cleaning independently on the existing minute schedule even when payment reconciliation fails", async () => {
  const fetch = vi.fn(async (request: Request) => new Response(null, { status: request.url.endsWith("reconcile-payments") ? 502 : 200 }));
  vi.stubGlobal("__onparPushWorker", { fetch });
  // Run the actual Worker schedule body with only its generated OpenNext module substituted.
  const source = readFileSync("cloudflare-worker.mjs", "utf8")
    .replace('import openNextWorker from "./.open-next/worker.js";', "const openNextWorker = globalThis.__onparPushWorker;")
    .replace(/export\s*\{[\s\S]*?\}\s*from\s*"\.\/.open-next\/worker.js";/, "");
  const worker = (await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`)).default;
  const pending: Promise<unknown>[] = [];
  const outcomes: Promise<PromiseSettledResult<unknown>>[] = [];
  await worker.scheduled({}, { STAFF_AUTH_SECRET: "synthetic-internal-secret" }, { waitUntil: (promise: Promise<unknown>) => {
    pending.push(promise); outcomes.push(Promise.allSettled([promise]).then(values => values[0]));
  } });
  expect(fetch.mock.calls.map(([request]) => request.url)).toEqual([
    "https://onparbookings.com/api/internal/reconcile-payments",
    "https://onparbookings.com/api/internal/cleaning-push",
  ]);
  expect(fetch.mock.calls.every(([request]) => request.headers.get("x-onpar-internal-secret") === "synthetic-internal-secret")).toBe(true);
  expect(pending).toHaveLength(2);
  expect((await Promise.all(outcomes)).map(value => value.status)).toEqual(["rejected", "fulfilled"]);
  expect(JSON.parse(readFileSync("wrangler.jsonc", "utf8")).triggers.crons).toContain("* * * * *");
});
