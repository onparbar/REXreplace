import { getSingaConfig } from "./config";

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
  const currentAdminLogin = isCurrentAdminLogin(cfg.authUrl);
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
    "User-Agent": "OnParKaraoke/1.0",
  };
  if (currentAdminLogin) {
    headers.Origin = cfg.authOrigin;
    headers.Referer = `${cfg.authOrigin}/auth/login`;
  }

  const res = await fetch(cfg.authUrl, {
    method: "POST",
    headers,
    body: JSON.stringify(
      currentAdminLogin
        ? {
            username: cfg.username,
            password: cfg.password,
          }
        : {
            grant_type: "password",
            username: cfg.username,
            password: cfg.password,
            scope: cfg.oauthScope,
          },
    ),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Singa login failed (${res.status}): ${text.slice(0, 200)}`);
  }

  cachedTokens = parseTokens(await res.json());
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
  const res = await fetch(cfg.authUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
    }),
  });

  if (!res.ok) {
    cachedTokens = null;
    return login();
  }

  cachedTokens = parseTokens(await res.json(), tokens.token_type);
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

async function singaRequest<T>(
  path: string,
  init: RequestInit = {},
  retry = true,
): Promise<T> {
  const cfg = getSingaConfig();
  const tokens = await getTokens();
  const headers = new Headers(init.headers);
  headers.set("Authorization", `${tokens.token_type} ${tokens.access_token}`);
  headers.set("Accept", "application/json");
  headers.set("User-Agent", "OnParKaraoke/1.0");
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(`https://${cfg.apiHost}/v1.4${path}`, {
    ...init,
    headers,
  });

  if (res.status === 401 && retry) {
    cachedTokens = null;
    return singaRequest(path, init, false);
  }

  if (!res.ok) {
    const text = await res.text();
    throw new Error(
      `Singa request failed (${res.status} ${path}): ${text.slice(0, 200)}`,
    );
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return (await res.json()) as T;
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

  const data = await singaRequest<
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
    throw new Error("Singa returned no codes");
  }

  return records;
}

export async function listSingaTimerDevices(): Promise<SingaTimerDevice[]> {
  const data = await singaRequest<SingaListResponse<SingaTimerDevice>>(
    "/pro/timer/devices/?page_size=100",
  );
  return data.results ?? [];
}

export async function createSingaDeviceSession(
  deviceId: string,
  durationMinutes: number,
): Promise<SingaTimerSession> {
  const duration = Math.min(1440, Math.max(1, Math.round(durationMinutes)));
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
  await singaRequest<void>(`/pro/timer/sessions/${sessionId}/`, {
    method: "DELETE",
  });
}
