import type { GoTabProductMapping } from "./config";
import { getGoTabConfig } from "./config";
import { fetchGoTabCatalog } from "./catalog";
import { buildAutoProductMap, type AutoMapResult } from "./auto-map";

export type ResolvedGoTabMap = {
  productMap: Record<string, GoTabProductMapping>;
  depositSpotUuid: string;
  source: "env" | "auto" | "merged";
  auto?: AutoMapResult;
  catalogFetchedAt?: string;
};

const CACHE_TTL_MS = 60 * 60 * 1000;
let cached: { value: ResolvedGoTabMap; expiresAt: number } | null = null;

function mergeMaps(
  auto: Record<string, GoTabProductMapping>,
  env: Record<string, GoTabProductMapping>,
): Record<string, GoTabProductMapping> {
  const merged = { ...auto };
  for (const [code, override] of Object.entries(env)) {
    merged[code] = { ...merged[code], ...override };
  }
  return merged;
}

export function clearGoTabMapCache(): void {
  cached = null;
}

export async function resolveGoTabMap(
  forceRefresh = false,
): Promise<ResolvedGoTabMap> {
  const cfg = getGoTabConfig();
  const envMap = cfg.productMap;
  const hasEnvOverrides = Object.keys(envMap).length > 0;

  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const catalog = await fetchGoTabCatalog();
  const auto = buildAutoProductMap(catalog);

  const productMap = hasEnvOverrides
    ? mergeMaps(auto.map, envMap)
    : auto.map;

  const value: ResolvedGoTabMap = {
    productMap,
    depositSpotUuid:
      cfg.depositSpotUuid || auto.depositSpotUuid || "",
    source: hasEnvOverrides ? "merged" : "auto",
    auto,
    catalogFetchedAt: catalog.fetchedAt,
  };

  cached = { value, expiresAt: Date.now() + CACHE_TTL_MS };
  return value;
}

export async function getProductMappingForRoom(
  resourceCode: string,
): Promise<GoTabProductMapping | undefined> {
  const resolved = await resolveGoTabMap();
  return resolved.productMap[resourceCode];
}
