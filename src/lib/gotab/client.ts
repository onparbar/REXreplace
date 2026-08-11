import { getGoTabConfig, type GoTabConfig } from "./config";

type GraphQLResponse<T> = {
  data?: T;
  errors?: { message: string }[];
};

let cachedBearer: { token: string; expiresAt: number } | null = null;

export async function getGoTabBearerToken(cfg: GoTabConfig): Promise<string> {
  if (cfg.bearer) return cfg.bearer;
  if (cachedBearer && cachedBearer.expiresAt > Date.now()) {
    return cachedBearer.token;
  }

  const res = await fetch("https://gotab.io/api/oauth/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      api_access_id: cfg.accessId,
      api_access_secret: cfg.accessSecret,
    }),
  });

  const raw = await res.text();
  let body: { token?: string; message?: string; expires_in?: number };
  try {
    body = JSON.parse(raw) as { token?: string; message?: string; expires_in?: number };
  } catch {
    throw new Error(`GoTab OAuth invalid JSON (${res.status}): ${raw.slice(0, 200)}`);
  }

  if (!body.token) {
    throw new Error(
      `GoTab OAuth failed (${res.status}): ${body.message || raw.slice(0, 300)}`,
    );
  }
  cachedBearer = {
    token: body.token,
    expiresAt: Date.now() + Math.max(60, body.expires_in ?? 3600) * 1000 - 60_000,
  };
  return body.token;
}

export async function gotabGraphQL<T>(
  query: string,
  variables: Record<string, unknown>,
): Promise<T> {
  const cfg = getGoTabConfig();
  const token = await getGoTabBearerToken(cfg);

  const res = await fetch(cfg.graphUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ query, variables }),
  });

  const raw = await res.text();
  let body: GraphQLResponse<T>;
  try {
    body = JSON.parse(raw) as GraphQLResponse<T>;
  } catch {
    throw new Error(`GoTab GraphQL invalid JSON (${res.status}): ${raw.slice(0, 200)}`);
  }

  if (body.errors?.length) {
    throw new Error(
      `GoTab GraphQL: ${body.errors.map((e) => e.message).join("; ")}`,
    );
  }

  if (!body.data) {
    throw new Error(`GoTab GraphQL empty response (${res.status})`);
  }

  return body.data;
}

export async function gotabRest<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const cfg = getGoTabConfig();
  const token = await getGoTabBearerToken(cfg);
  const url = `${cfg.restBaseUrl}${path.startsWith("/") ? path : `/${path}`}`;

  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
      ...(init?.headers as Record<string, string>),
    },
  });

  const raw = await res.text();
  if (!res.ok) {
    throw new Error(`GoTab REST ${res.status}: ${raw.slice(0, 400)}`);
  }

  if (!raw) return {} as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new Error(`GoTab REST invalid JSON: ${raw.slice(0, 200)}`);
  }
}
