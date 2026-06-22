import { getSingaConfig } from "./config";

type SingaTokens = {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expiresAt: number;
};

let cachedTokens: SingaTokens | null = null;

async function login(): Promise<SingaTokens> {
  const cfg = getSingaConfig();
  const res = await fetch(cfg.authUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "password",
      username: cfg.username,
      password: cfg.password,
      scope: cfg.oauthScope,
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Singa login failed (${res.status}): ${text.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    access_token: string;
    refresh_token: string;
    token_type: string;
    expires_in?: number;
  };

  cachedTokens = {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    token_type: data.token_type || "Bearer",
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 - 60_000,
  };
  return cachedTokens;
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

  const data = (await res.json()) as {
    access_token: string;
    refresh_token: string;
    token_type: string;
    expires_in?: number;
  };

  cachedTokens = {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    token_type: data.token_type || tokens.token_type,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 - 60_000,
  };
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

/**
 * Create pre-generated Karaoke Box codes via Singa Admin API.
 * POST /v1.4/pro/timer/codes/batch/ { duration, count }
 */
export async function createSingaCodes(
  durationMinutes: number,
  count = 1,
): Promise<SingaCodeRecord[]> {
  const cfg = getSingaConfig();
  const tokens = await getTokens();
  const duration = Math.min(1440, Math.max(1, Math.round(durationMinutes)));
  const batchCount = Math.min(100, Math.max(1, count));

  const res = await fetch(
    `https://${cfg.apiHost}/v1.4/pro/timer/codes/batch/`,
    {
      method: "POST",
      headers: {
        Authorization: `${tokens.token_type} ${tokens.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ duration, count: batchCount }),
    },
  );

  if (!res.ok) {
    const text = await res.text();
    throw new Error(
      `Singa code generation failed (${res.status}): ${text.slice(0, 200)}`,
    );
  }

  const data = await res.json();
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
