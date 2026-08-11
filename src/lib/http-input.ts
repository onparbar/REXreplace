import "server-only";

import type { NextRequest } from "next/server";

const DEFAULT_MAX_JSON_BYTES = 32_768;

export async function readJsonBody<T extends object>(
  request: NextRequest,
  maxBytes = DEFAULT_MAX_JSON_BYTES,
): Promise<T | null> {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) return null;

  const raw = await request.text();
  if (!raw || Buffer.byteLength(raw, "utf8") > maxBytes) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as T)
      : null;
  } catch {
    return null;
  }
}
