import "server-only";
import {
  EVENT_HOST_VIP_CATALOG_SNAPSHOT,
  type VipCatalog,
} from "@/lib/vip-package";

const CACHE_MILLISECONDS = 15 * 60 * 1000;
let cache: { value: VipCatalog; expiresAt: number } | null = null;

function eventHostOrigin(): string | null {
  const explicit = process.env.EVENT_HOST_API_ORIGIN?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  const scheduleUrl = process.env.ENTERTAINMENT_SCHEDULE_API_URL?.trim();
  if (!scheduleUrl) return null;
  try {
    return new URL(scheduleUrl).origin;
  } catch {
    return null;
  }
}

function validCatalog(value: unknown): VipCatalog | null {
  const catalog = value as Partial<VipCatalog> | null;
  if (
    !catalog ||
    !Array.isArray(catalog.platters) ||
    catalog.platters.length < 2 ||
    !catalog.dessert ||
    !catalog.miniGolf ||
    !Number.isInteger(catalog.minimumSpendCents)
  ) {
    return null;
  }
  return {
    ...catalog,
    source: "event-host-api",
    platters: catalog.platters.filter((item) => item.code !== "veggie-tray"),
  } as VipCatalog;
}

async function fetchCatalogEndpoint(origin: string): Promise<VipCatalog | null> {
  const token = process.env.ENTERTAINMENT_SCHEDULE_API_TOKEN?.trim();
  const response = await fetch(`${origin}/api/vip-catalog`, {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(4_000),
  });
  if (!response.ok) return null;
  const body = (await response.json()) as { catalog?: unknown } | unknown;
  return validCatalog(
    typeof body === "object" && body && "catalog" in body
      ? (body as { catalog: unknown }).catalog
      : body,
  );
}

async function fetchDessertPrice(origin: string): Promise<number | null> {
  const pin = process.env.EVENT_HOST_ADMIN_PIN?.trim();
  if (!pin) return null;

  const login = await fetch(`${origin}/api/admin-session`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pin }),
    cache: "no-store",
    signal: AbortSignal.timeout(4_000),
  });
  if (!login.ok) return null;
  const cookie = login.headers.get("set-cookie");
  if (!cookie) return null;

  const response = await fetch(`${origin}/api/checklists`, {
    headers: { cookie },
    cache: "no-store",
    signal: AbortSignal.timeout(4_000),
  });
  if (!response.ok) return null;
  const body = (await response.json()) as {
    records?: Array<{
      food?: Record<string, { manualPrice?: string | number }>;
      updatedAt?: string;
    }>;
  };
  const records = [...(body.records ?? [])].sort((a, b) =>
    String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")),
  );
  for (const record of records) {
    const price = Number(record.food?.["dessert-platter"]?.manualPrice);
    if (Number.isFinite(price) && price > 0) return Math.round(price * 100);
  }
  return null;
}

export async function getVipCatalog(force = false): Promise<VipCatalog> {
  if (!force && cache && cache.expiresAt > Date.now()) return cache.value;

  let value = EVENT_HOST_VIP_CATALOG_SNAPSHOT;
  const origin = eventHostOrigin();
  if (origin) {
    try {
      const remote = await fetchCatalogEndpoint(origin);
      if (remote) {
        value = remote;
      } else {
        const dessertPriceCents = await fetchDessertPrice(origin);
        if (dessertPriceCents) {
          value = {
            ...EVENT_HOST_VIP_CATALOG_SNAPSHOT,
            source: "event-host-api",
            updatedAt: new Date().toISOString(),
            dessert: {
              ...EVENT_HOST_VIP_CATALOG_SNAPSHOT.dessert,
              unitPriceCents: dessertPriceCents,
            },
          };
        }
      }
    } catch {
      value = EVENT_HOST_VIP_CATALOG_SNAPSHOT;
    }
  }

  cache = { value, expiresAt: Date.now() + CACHE_MILLISECONDS };
  return value;
}
