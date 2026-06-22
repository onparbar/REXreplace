export type GoTabProductMapping = {
  productUuid: string;
  spotUuid?: string;
  depositProductUuid?: string;
};

export type GoTabConfig = {
  locationUuid: string;
  accessId: string;
  accessSecret: string;
  bearer: string;
  graphUrl: string;
  restBaseUrl: string;
  webhookSecret: string;
  notesPlatformKey: string;
  productMap: Record<string, GoTabProductMapping>;
  depositSpotUuid: string;
  karaokeNamePatterns: string[];
};

function firstEnv(...names: string[]): string {
  for (const name of names) {
    const value = (process.env[name] || "").trim();
    if (value) return value;
  }
  return "";
}

function parseProductMap(): Record<string, GoTabProductMapping> {
  const raw = firstEnv("GOTAB_PRODUCT_MAP_JSON", "GO_TAB_PRODUCT_MAP_JSON");
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, GoTabProductMapping>;
  } catch {
    throw new Error("GOTAB_PRODUCT_MAP_JSON is not valid JSON");
  }
}

function parsePatterns(): string[] {
  const raw = firstEnv("GOTAB_KARAOKE_NAME_PATTERNS");
  if (!raw) {
    return [
      "disco inferno",
      "gem room",
      "ocean room",
      "the prime",
      "royal room",
      "vip large",
      "vip small",
      "vip 1",
      "vip 2",
      "karaoke",
    ];
  }
  return raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}

export function getGoTabConfig(): GoTabConfig {
  const locationUuid = firstEnv(
    "GOTAB_LOCATION_UUID",
    "LOCATION_UUID",
    "GO_TAB_LOCATION_UUID",
  );
  const accessId = firstEnv(
    "GOTAB_API_ACCESS_ID",
    "GO_TAB_API_ACCESS_KEY",
    "GO_TAB_API_ACCESS_ID",
    "GOTAB_API_ACCESS_KEY",
    "API_ACCESS_ID",
  );
  const accessSecret = firstEnv(
    "GOTAB_API_ACCESS_SECRET",
    "GO_TAB_API_ACCESS_SECRET",
    "API_ACCESS_SECRET",
  );
  const bearer = firstEnv("GOTAB_API_TOKEN", "GO_TAB_API_TOKEN");
  const graphUrl = (
    process.env.GOTAB_GRAPHQL_URL ||
    process.env.GO_TAB_GRAPHQL_URL ||
    "https://gotab.io/api/v2/graph"
  ).trim();
  const restBaseUrl = (
    process.env.GOTAB_REST_BASE_URL || "https://gotab.io/api"
  ).trim();

  if (!locationUuid) {
    throw new Error(
      "Missing GoTab location. Set GOTAB_LOCATION_UUID or LOCATION_UUID",
    );
  }
  if (!bearer && (!accessId || !accessSecret)) {
    throw new Error(
      "Missing GoTab API credentials. Set GO_TAB_API_ACCESS_KEY and GO_TAB_API_ACCESS_SECRET",
    );
  }

  return {
    locationUuid,
    accessId,
    accessSecret,
    bearer,
    graphUrl,
    restBaseUrl,
    webhookSecret: firstEnv("GOTAB_WEBHOOK_SECRET", "GO_TAB_WEBHOOK_SECRET"),
    notesPlatformKey: firstEnv("GOTAB_NOTES_PLATFORM_KEY") || "onpar_reservations",
    productMap: parseProductMap(),
    depositSpotUuid: firstEnv("GOTAB_DEPOSIT_SPOT_UUID"),
    karaokeNamePatterns: parsePatterns(),
  };
}

export function isGoTabConfigured(): boolean {
  try {
    getGoTabConfig();
    return true;
  } catch {
    return false;
  }
}
