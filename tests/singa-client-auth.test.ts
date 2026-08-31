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
    process.env.SINGA_USERNAME = "venue-user";
    process.env.SINGA_PASSWORD = "venue-password";
    delete process.env.SINGA_AUTH_URL;
    delete process.env.SINGA_AUTH_ORIGIN;
    delete process.env.SINGA_API_HOST;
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
