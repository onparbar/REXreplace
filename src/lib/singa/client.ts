import { getSingaConfig } from "./config";
import { queueSingaIncident, singaFailureNeedsAlert, type SingaIncident } from "./incident-alert";

async function singaFetch(url: string, init: RequestInit, area: SingaIncident["area"]): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    queueSingaIncident({ area, issue: "network request failed" });
    throw error;
  }
}

async function singaJson<T>(response: Response, area: SingaIncident["area"]): Promise<T> {
  try {
    return await response.json() as T;
  } catch (error) {
    queueSingaIncident({ area, issue: "unexpected API response" });
    throw error;
  }
}

type SingaTokens = {
  access_token: string;
  refresh_token?: string;
  token_type: string;
  expiresAt: number;
};

let cachedTokens: SingaTokens | null = null;
let loginPromise: Promise<SingaTokens> | null = null;

type SingaTokenPayload = {
  access_token?: unknown;
  refresh_token?: unknown;
  token_type?: unknown;
  expires_in?: unknown;
};

function isCurrentAdminLogin(authUrl: string): boolean {
  try {
    return new URL(authUrl).pathname.replace(/\/+$/, "") === "/api/auth/login";
  } catch {
    return false;
  }
}

function parseTokens(
  response: unknown,
  fallbackTokenType = "Bearer",
): SingaTokens {
  const envelope = response as
    | (SingaTokenPayload & { data?: SingaTokenPayload })
    | null;
  const payload = envelope?.data ?? envelope;
  if (!payload || typeof payload.access_token !== "string") {
    queueSingaIncident({ area: "login", issue: "login response changed" });
    throw new Error("Singa login returned no access token");
  }

  const expiresIn =
    typeof payload.expires_in === "number" && payload.expires_in > 0
      ? payload.expires_in
      : 3600;
  const lifetimeMs = expiresIn * 1000;
  const safetyWindowMs = Math.min(60_000, Math.floor(lifetimeMs / 10));

  return {
    access_token: payload.access_token,
    refresh_token:
      typeof payload.refresh_token === "string"
        ? payload.refresh_token
        : undefined,
    token_type:
      typeof payload.token_type === "string"
        ? payload.token_type
        : fallbackTokenType,
    expiresAt: Date.now() + lifetimeMs - safetyWindowMs,
  };
}

async function performLogin(): Promise<SingaTokens> {
  const cfg = getSingaConfig();
  const legacy = cfg.legacy;
  if (!legacy) {
    throw new Error("Singa legacy credentials are not configured");
  }
  const currentAdminLogin = isCurrentAdminLogin(legacy.authUrl);
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
    "User-Agent": "OnParKaraoke/1.0",
  };
  if (currentAdminLogin) {
    headers.Origin = legacy.authOrigin;
    headers.Referer = `${legacy.authOrigin}/auth/login`;
  }

  const res = await singaFetch(legacy.authUrl, {
    method: "POST",
    headers,
    body: JSON.stringify(
      currentAdminLogin
          ? {
            username: legacy.username,
            password: legacy.password,
          }
        : {
            grant_type: "password",
            username: legacy.username,
            password: legacy.password,
            scope: legacy.oauthScope,
          },
    ),
  }, "login");

  if (!res.ok) {
    if (singaFailureNeedsAlert(res.status, "/auth/login")) queueSingaIncident({ area: "login", issue: `HTTP ${res.status}` });
    const text = await res.text();
    throw new Error(`Singa login failed (${res.status}): ${text.slice(0, 200)}`);
  }

  cachedTokens = parseTokens(await singaJson(res, "login"));
  return cachedTokens;
}

async function login(): Promise<SingaTokens> {
  if (loginPromise) return loginPromise;

  const pending = performLogin();
  loginPromise = pending;
  try {
    return await pending;
  } finally {
    if (loginPromise === pending) loginPromise = null;
  }
}

async function refreshTokens(tokens: SingaTokens): Promise<SingaTokens> {
  const cfg = getSingaConfig();
  const legacy = cfg.legacy;
  if (!legacy) {
    cachedTokens = null;
    return login();
  }
  const res = await singaFetch(legacy.authUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
    }),
  }, "login");

  if (!res.ok) {
    cachedTokens = null;
    return login();
  }

  cachedTokens = parseTokens(await singaJson(res, "login"), tokens.token_type);
  return cachedTokens;
}

async function getTokens(): Promise<SingaTokens> {
  if (cachedTokens && cachedTokens.expiresAt > Date.now()) {
    return cachedTokens;
  }
  if (cachedTokens?.refresh_token) {
    return refreshTokens(cachedTokens);
  }
  return login();
}

export type SingaCodeRecord = {
  id?: number | string;
  code: string;
  duration?: number;
  expires_at?: string;
};

export type SingaTimerSession = {
  id: number | string;
  expires_at: string;
  activated_at?: string;
  created_at?: string;
  is_active?: boolean;
  count?: number;
};

export type SingaTimerDevice = {
  id: string;
  name: string;
  username?: string;
  last_access?: string | null;
  session?: SingaTimerSession | null;
};

type SingaListResponse<T> = {
  results?: T[];
  data?: T[];
};

type SingaCursorResponse<T> = {
  items?: T[];
  next_cursor?: string | null;
};

type SingaBusinessTimerDevice = Omit<SingaTimerDevice, "session"> & {
  active_session?: Pick<SingaTimerSession, "id" | "expires_at"> | null;
};

function businessApiConfig() {
  return getSingaConfig().businessApi;
}

function withOrganizationId(
  path: string,
  organizationId: string,
  extra: Record<string, string> = {},
): string {
  const params = new URLSearchParams({ organization_id: organizationId, ...extra });
  return `${path}?${params.toString()}`;
}

async function singaBusinessRequest<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const cfg = businessApiConfig();
  if (!cfg) {
    throw new Error("Singa Business API credentials are not configured");
  }
  const headers = new Headers(init.headers);
  headers.set("X-API-Key", cfg.apiKey);
  headers.set("Accept", "application/json");
  headers.set("User-Agent", "OnParKaraoke/1.0");
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await singaFetch(`${cfg.baseUrl.replace(/\/+$/, "")}/v1${path}`, {
    ...init,
    headers,
  }, "room timers");

  if (!res.ok) {
    if (singaFailureNeedsAlert(res.status, path)) queueSingaIncident({ area: "room timers", issue: `HTTP ${res.status}` });
    const text = await res.text();
    throw new Error(
      `Singa request failed (${res.status} ${path}): ${text.slice(0, 200)}`,
    );
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return singaJson<T>(res, "room timers");
}

async function singaRequest<T>(
  path: string,
  init: RequestInit = {},
  retry = true,
): Promise<T> {
  const cfg = getSingaConfig();
  const legacy = cfg.legacy;
  if (!legacy) {
    throw new Error("Singa legacy credentials are not configured");
  }
  const tokens = await getTokens();
  const headers = new Headers(init.headers);
  headers.set("Authorization", `${tokens.token_type} ${tokens.access_token}`);
  headers.set("Accept", "application/json");
  headers.set("User-Agent", "OnParKaraoke/1.0");
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await singaFetch(`https://${legacy.apiHost}/v1.4${path}`, {
    ...init,
    headers,
  }, "room timers");

  if (res.status === 401 && retry) {
    cachedTokens = null;
    return singaRequest(path, init, false);
  }

  if (!res.ok) {
    if (singaFailureNeedsAlert(res.status, path)) queueSingaIncident({ area: "room timers", issue: `HTTP ${res.status}` });
    const text = await res.text();
    throw new Error(
      `Singa request failed (${res.status} ${path}): ${text.slice(0, 200)}`,
    );
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return singaJson<T>(res, "room timers");
}

/**
 * Create pre-generated Karaoke Box codes via Singa Admin API.
 * POST /v1.4/pro/timer/codes/batch/ { duration, count }
 */
export async function createSingaCodes(
  durationMinutes: number,
  count = 1,
): Promise<SingaCodeRecord[]> {
  const duration = Math.min(1440, Math.max(1, Math.round(durationMinutes)));
  const batchCount = Math.min(100, Math.max(1, count));

  const business = businessApiConfig();
  const data = business
    ? await singaBusinessRequest<SingaCodeRecord[]>("/timer/codes/batch", {
        method: "POST",
        body: JSON.stringify({
          organization_id: business.organizationId,
          duration,
          count: batchCount,
        }),
      })
    : await singaRequest<
        SingaCodeRecord[] | SingaListResponse<SingaCodeRecord>
      >("/pro/timer/codes/batch/", {
        method: "POST",
        body: JSON.stringify({ duration, count: batchCount }),
      });
  const records: SingaCodeRecord[] = Array.isArray(data)
    ? data
    : Array.isArray(data?.results)
      ? data.results
      : Array.isArray(data?.data)
        ? data.data
        : [];

  if (!records.length || !records[0]?.code) {
    queueSingaIncident({ area: "room timers", issue: "code response changed" });
    throw new Error("Singa returned no codes");
  }

  return records;
}

export async function listSingaTimerDevices(): Promise<SingaTimerDevice[]> {
  const business = businessApiConfig();
  if (business) {
    const data = await singaBusinessRequest<
      SingaCursorResponse<SingaBusinessTimerDevice>
    >(
      withOrganizationId("/timer/devices", business.organizationId, {
        limit: "100",
      }),
    );
    if (!Array.isArray(data?.items)) {
      queueSingaIncident({ area: "room timers", issue: "device response changed" });
      throw new Error("Singa device response format changed");
    }
    return (data.items ?? []).map(({ active_session, ...device }) => ({
      ...device,
      session: active_session
        ? { ...active_session, is_active: true }
        : null,
    }));
  }

  const data = await singaRequest<SingaListResponse<SingaTimerDevice>>(
    "/pro/timer/devices/?page_size=100",
  );
  if (!Array.isArray(data?.results)) {
    queueSingaIncident({ area: "room timers", issue: "device response changed" });
    throw new Error("Singa device response format changed");
  }
  return data.results ?? [];
}

export async function createSingaDeviceSession(
  deviceId: string,
  durationMinutes: number,
): Promise<SingaTimerSession> {
  const duration = Math.min(1440, Math.max(1, Math.round(durationMinutes)));
  const business = businessApiConfig();
  if (business) {
    const records = await singaBusinessRequest<SingaCodeRecord[]>(
      "/timer/codes/batch",
      {
        method: "POST",
        body: JSON.stringify({
          organization_id: business.organizationId,
          duration,
          count: 1,
        }),
      },
    );
    const code = records[0]?.code;
    if (!code) {
      queueSingaIncident({ area: "room timers", issue: "activation response changed" });
      throw new Error("Singa returned no device activation code");
    }

    return singaBusinessRequest<SingaTimerSession>("/timer/sessions", {
      method: "POST",
      body: JSON.stringify({
        organization_id: business.organizationId,
        code,
        device_id: deviceId,
      }),
    });
  }

  const data = await singaRequest<
    SingaCodeRecord[] | SingaListResponse<SingaCodeRecord>
  >("/pro/timer/codes/batch/", {
    method: "POST",
    body: JSON.stringify({ duration, count: 1 }),
  });
  const records = Array.isArray(data)
    ? data
    : Array.isArray(data.results)
      ? data.results
      : data.data ?? [];
  const code = records[0]?.code;
  if (!code) {
    queueSingaIncident({ area: "room timers", issue: "activation response changed" });
    throw new Error("Singa returned no device activation code");
  }

  return singaRequest<SingaTimerSession>("/pro/timer/sessions/", {
    method: "POST",
    body: JSON.stringify({ code, device_id: deviceId }),
  });
}

export async function updateSingaTimerSession(
  sessionId: number | string,
  expiresAt: string,
): Promise<SingaTimerSession> {
  const business = businessApiConfig();
  if (business) {
    return singaBusinessRequest<SingaTimerSession>(
      withOrganizationId(
        `/timer/sessions/${encodeURIComponent(String(sessionId))}`,
        business.organizationId,
      ),
      {
        method: "PUT",
        body: JSON.stringify({ expires_at: expiresAt }),
      },
    );
  }

  return singaRequest<SingaTimerSession>(
    `/pro/timer/sessions/${sessionId}/`,
    {
      method: "PUT",
      body: JSON.stringify({ count: 1, expires_at: expiresAt }),
    },
  );
}

export async function deleteSingaTimerSession(
  sessionId: number | string,
): Promise<void> {
  const business = businessApiConfig();
  if (business) {
    await singaBusinessRequest<void>(
      withOrganizationId(
        `/timer/sessions/${encodeURIComponent(String(sessionId))}`,
        business.organizationId,
      ),
      { method: "DELETE" },
    );
    return;
  }

  await singaRequest<void>(`/pro/timer/sessions/${sessionId}/`, {
    method: "DELETE",
  });
}
