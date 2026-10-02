import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORIGINAL_ENV = { ...process.env };
const AUTH_URL = "https://admin.singa.com/api/auth/login";
const DEVICES_URL =
  "https://api.singa.com/v1.4/pro/timer/devices/?page_size=100";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Singa client authentication", () => {
  beforeEach(() => {
    vi.resetModules();
    delete process.env.SINGA_API_KEY;
    delete process.env.SINGA_ORGANIZATION_ID;
    delete process.env.SINGA_BUSINESS_API_URL;
    process.env.SINGA_USERNAME = "venue-user";
    process.env.SINGA_PASSWORD = "venue-password";
    delete process.env.SINGA_AUTH_URL;
    delete process.env.SINGA_AUTH_ORIGIN;
    delete process.env.SINGA_API_HOST;
  });

  it("uses a scoped Business API key without calling the admin login", async () => {
    process.env.SINGA_API_KEY = "business-key";
    process.env.SINGA_ORGANIZATION_ID = "org_onpar";
    delete process.env.SINGA_USERNAME;
    delete process.env.SINGA_PASSWORD;

    const fetchMock = vi.fn(
      async (input: string | URL | Request, _init?: RequestInit) => {
        void _init;
        const url = input.toString();
        if (
          url ===
          "https://business-api.singa.com/v1/timer/devices?organization_id=org_onpar&limit=100"
        ) {
          return jsonResponse({
            items: [
              {
                id: "prime",
                name: "Prime",
                active_session: {
                  id: "session-1",
                  expires_at: "2026-10-02T18:00:00.000Z",
                },
              },
            ],
            next_cursor: null,
          });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    const { listSingaTimerDevices } = await import("@/lib/singa/client");
    const devices = await listSingaTimerDevices();

    expect(devices).toEqual([
      {
        id: "prime",
        name: "Prime",
        session: {
          id: "session-1",
          expires_at: "2026-10-02T18:00:00.000Z",
          is_active: true,
        },
      },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0];
    const headers = new Headers(init?.headers);
    expect(headers.get("X-API-Key")).toBe("business-key");
    expect(headers.get("Authorization")).toBeNull();
  });

  it("creates, extends, and ends a device session through the Business API", async () => {
    process.env.SINGA_API_KEY = "business-key";
    process.env.SINGA_ORGANIZATION_ID = "org_onpar";
    delete process.env.SINGA_USERNAME;
    delete process.env.SINGA_PASSWORD;

    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = input.toString();
        if (url.endsWith("/v1/timer/codes/batch")) {
          expect(JSON.parse(String(init?.body))).toEqual({
            organization_id: "org_onpar",
            duration: 62,
            count: 1,
          });
          return jsonResponse([{ code: "A1B2", duration: 62 }], 201);
        }
        if (url.endsWith("/v1/timer/sessions")) {
          expect(JSON.parse(String(init?.body))).toEqual({
            organization_id: "org_onpar",
            code: "A1B2",
            device_id: "prime-device",
          });
          return jsonResponse(
            {
              id: "session-1",
              expires_at: "2026-10-02T18:00:00.000Z",
              is_active: true,
            },
            201,
          );
        }
        if (
          url ===
          "https://business-api.singa.com/v1/timer/sessions/session-1?organization_id=org_onpar"
        ) {
          if (init?.method === "PUT") {
            expect(JSON.parse(String(init.body))).toEqual({
              expires_at: "2026-10-02T19:00:00.000Z",
            });
            return jsonResponse({
              id: "session-1",
              expires_at: "2026-10-02T19:00:00.000Z",
              is_active: true,
            });
          }
          if (init?.method === "DELETE") {
            return new Response(null, { status: 204 });
          }
        }
        throw new Error(`Unexpected fetch: ${url}`);
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    const {
      createSingaDeviceSession,
      deleteSingaTimerSession,
      updateSingaTimerSession,
    } = await import("@/lib/singa/client");

    const created = await createSingaDeviceSession("prime-device", 62);
    expect(created.id).toBe("session-1");
    const updated = await updateSingaTimerSession(
      created.id,
      "2026-10-02T19:00:00.000Z",
    );
    expect(updated.expires_at).toBe("2026-10-02T19:00:00.000Z");
    await deleteSingaTimerSession(created.id);

    expect(fetchMock).toHaveBeenCalledTimes(4);
    for (const [, init] of fetchMock.mock.calls) {
      expect(new Headers(init?.headers).get("X-API-Key")).toBe(
        "business-key",
      );
    }
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...ORIGINAL_ENV };
  });

  it("uses Singa's current admin login contract", async () => {
    const fetchMock = vi.fn(
      async (input: string | URL | Request, _init?: RequestInit) => {
        void _init;
        const url = input.toString();
        if (url === AUTH_URL) {
          return jsonResponse({
            success: true,
            data: {
              access_token: "current-token",
              token_type: "Bearer",
              expires_in: 600,
            },
          });
        }
        if (url === DEVICES_URL) {
          return jsonResponse({ results: [{ id: "prime", name: "Prime" }] });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    const { listSingaTimerDevices } = await import("@/lib/singa/client");
    const devices = await listSingaTimerDevices();

    expect(devices).toEqual([{ id: "prime", name: "Prime" }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const [, loginInit] = fetchMock.mock.calls[0];
    const loginHeaders = new Headers(loginInit?.headers);
    expect(fetchMock.mock.calls[0][0].toString()).toBe(AUTH_URL);
    expect(loginHeaders.get("Origin")).toBe("https://admin.singa.com");
    expect(loginHeaders.get("Referer")).toBe(
      "https://admin.singa.com/auth/login",
    );
    expect(JSON.parse(String(loginInit?.body))).toEqual({
      username: "venue-user",
      password: "venue-password",
    });

    const [, devicesInit] = fetchMock.mock.calls[1];
    const devicesHeaders = new Headers(devicesInit?.headers);
    expect(fetchMock.mock.calls[1][0].toString()).toBe(DEVICES_URL);
    expect(devicesHeaders.get("Authorization")).toBe("Bearer current-token");
  });

  it("shares one login across concurrent Singa requests", async () => {
    let authCalls = 0;
    const fetchMock = vi.fn(
      async (input: string | URL | Request, _init?: RequestInit) => {
        void _init;
        const url = input.toString();
        if (url === AUTH_URL) {
          authCalls += 1;
          await new Promise((resolve) => setTimeout(resolve, 10));
          return jsonResponse({
            data: {
              access_token: "shared-token",
              token_type: "Bearer",
              expires_in: 600,
            },
          });
        }
        if (url === DEVICES_URL) return jsonResponse({ results: [] });
        throw new Error(`Unexpected fetch: ${url}`);
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    const { listSingaTimerDevices } = await import("@/lib/singa/client");
    await Promise.all([
      listSingaTimerDevices(),
      listSingaTimerDevices(),
      listSingaTimerDevices(),
    ]);

    expect(authCalls).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("keeps the legacy OAuth contract available for an explicit override", async () => {
    process.env.SINGA_AUTH_URL =
      "https://legacy.example.test/api/auth/token/";
    const fetchMock = vi.fn(
      async (input: string | URL | Request, _init?: RequestInit) => {
        void _init;
        const url = input.toString();
        if (url === process.env.SINGA_AUTH_URL) {
          return jsonResponse({
            access_token: "legacy-token",
            refresh_token: "legacy-refresh",
            token_type: "Bearer",
            expires_in: 3600,
          });
        }
        if (url === DEVICES_URL) return jsonResponse({ results: [] });
        throw new Error(`Unexpected fetch: ${url}`);
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    const { listSingaTimerDevices } = await import("@/lib/singa/client");
    await listSingaTimerDevices();

    const [, loginInit] = fetchMock.mock.calls[0];
    expect(JSON.parse(String(loginInit?.body))).toMatchObject({
      grant_type: "password",
      username: "venue-user",
      password: "venue-password",
    });
  });
});
