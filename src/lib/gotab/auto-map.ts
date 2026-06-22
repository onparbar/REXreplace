import { RESOURCES } from "@/lib/constants";
import type { GoTabProductMapping } from "./config";
import type { GoTabCatalog, GoTabCatalogProduct, GoTabCatalogSpot } from "./catalog";

/** Extra names from REX public booking vs host calendar. */
const RESOURCE_ALIASES: Record<string, string[]> = {
  DI: ["disco inferno", "disco"],
  GR: ["gem room", "the gem room", "gem"],
  OR: ["ocean room", "the ocean room", "ocean"],
  P: ["the prime", "prime", "prime room"],
  RR: ["royal room", "royal"],
  VIPL: ["vip large", "vip 1", "vipl", "vip large room"],
  VIPS: ["vip small", "vip 2", "vips", "vip small room"],
};

const DEPOSIT_KEYWORDS = [
  "deposit",
  "reservation",
  "reserve",
  "rex",
  "booking fee",
  "prepaid",
];

const RESERVATION_PRODUCT_KEYWORDS = [
  "karaoke",
  "vip",
  "room",
  "hour",
  "entertainment",
  "reservation",
  "disco",
  "gem",
  "ocean",
  "prime",
  "royal",
];

export type AutoMapEntry = GoTabProductMapping & {
  productName?: string;
  spotName?: string;
  productScore: number;
  spotScore: number;
};

export type AutoMapResult = {
  map: Record<string, AutoMapEntry>;
  depositSpotUuid: string | null;
  depositSpotName: string | null;
  depositProductUuid: string | null;
  depositProductName: string | null;
  unmatchedResources: string[];
  unmatchedProducts: string[];
};

function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/^the /, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokens(s: string): string[] {
  return normalize(s)
    .split(" ")
    .filter((t) => t.length > 1);
}

function scoreMatch(aliases: string[], candidate: string): number {
  const c = normalize(candidate);
  if (!c) return 0;

  let best = 0;
  for (const alias of aliases) {
    const a = normalize(alias);
    if (!a) continue;
    if (c === a) best = Math.max(best, 100);
    else if (c.includes(a) || a.includes(c)) best = Math.max(best, 85);

    const aTokens = tokens(a);
    const cTokens = new Set(tokens(c));
    let overlap = 0;
    for (const t of aTokens) {
      if (cTokens.has(t)) overlap++;
    }
    if (aTokens.length > 0) {
      best = Math.max(best, Math.round((overlap / aTokens.length) * 70));
    }
  }
  return best;
}

function resourceAliases(code: string, displayName: string): string[] {
  const base = [displayName, code.toLowerCase(), ...(RESOURCE_ALIASES[code] ?? [])];
  return [...new Set(base.map(normalize).filter(Boolean))];
}

function looksLikeReservationProduct(p: GoTabCatalogProduct): boolean {
  const hay = normalize(
    [p.name, p.shortName, p.description, p.categoryName].filter(Boolean).join(" "),
  );
  return RESERVATION_PRODUCT_KEYWORDS.some((k) => hay.includes(k));
}

function looksLikeDepositProduct(p: GoTabCatalogProduct): boolean {
  const hay = normalize([p.name, p.shortName, p.description].filter(Boolean).join(" "));
  return DEPOSIT_KEYWORDS.some((k) => hay.includes(k));
}

function looksLikeDepositSpot(s: GoTabCatalogSpot): boolean {
  const hay = normalize([s.name, s.urlName].filter(Boolean).join(" "));
  return DEPOSIT_KEYWORDS.some((k) => hay.includes(k));
}

function isVariantProduct(name: string): boolean {
  const n = normalize(name);
  return (
    n.includes("fri-sat") ||
    n.includes("fri sat") ||
    n.includes("sun-thur") ||
    n.includes("sun thur") ||
    n.includes("coupon") ||
    n.includes("elite") ||
    n.includes("experience")
  );
}

function pickBestProduct(
  aliases: string[],
  products: GoTabCatalogProduct[],
  used: Set<string>,
): { product: GoTabCatalogProduct; score: number } | null {
  let best: { product: GoTabCatalogProduct; score: number } | null = null;

  for (const product of products) {
    if (used.has(product.productUuid)) continue;
    if (!looksLikeReservationProduct(product)) continue;
    if (isVariantProduct(product.name)) continue;

    const score = Math.max(
      scoreMatch(aliases, product.name),
      product.shortName ? scoreMatch(aliases, product.shortName) : 0,
    );

    if (score >= 70 && (!best || score > best.score)) {
      best = { product, score };
    }
  }

  return best;
}

function pickBestSpot(
  aliases: string[],
  spots: GoTabCatalogSpot[],
  used: Set<string>,
): { spot: GoTabCatalogSpot; score: number } | null {
  let best: { spot: GoTabCatalogSpot; score: number } | null = null;

  for (const spot of spots) {
    if (used.has(spot.spotUuid)) continue;
    const name = spot.name ?? "";
    if (/public karaoke|convo|desk|\d{2}$/i.test(name) && !aliases.some((a) => name.toLowerCase().includes(a.replace("the ", "")))) {
      continue;
    }
    const score = Math.max(
      scoreMatch(aliases, spot.name),
      spot.urlName ? scoreMatch(aliases, spot.urlName) : 0,
    );
    if (score >= 70 && (!best || score > best.score)) {
      best = { spot, score };
    }
  }

  return best;
}

function pickDepositProduct(products: GoTabCatalogProduct[]): GoTabCatalogProduct | null {
  const candidates = products.filter(looksLikeDepositProduct);
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const aName = normalize(a.name);
    const bName = normalize(b.name);
    if (aName.includes("reservations deposit") && !bName.includes("reservations deposit")) return -1;
    if (bName.includes("reservations deposit") && !aName.includes("reservations deposit")) return 1;
    if (aName.includes("deposit") && !bName.includes("deposit")) return -1;
    if (bName.includes("deposit") && !aName.includes("deposit")) return 1;
    return aName.localeCompare(bName);
  });
  return candidates[0];
}

function pickDepositSpot(spots: GoTabCatalogSpot[]): GoTabCatalogSpot | null {
  const candidates = spots.filter(looksLikeDepositSpot);
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) {
    candidates.sort((a, b) => normalize(a.name).localeCompare(normalize(b.name)));
    return candidates[0];
  }
  return null;
}

export function buildAutoProductMap(catalog: GoTabCatalog): AutoMapResult {
  const map: Record<string, AutoMapEntry> = {};
  const usedProducts = new Set<string>();
  const usedSpots = new Set<string>();
  const unmatchedResources: string[] = [];

  for (const resource of RESOURCES) {
    const aliases = resourceAliases(resource.code, resource.name);
    const productPick = pickBestProduct(aliases, catalog.products, usedProducts);
    const spotPick = pickBestSpot(aliases, catalog.spots, usedSpots);

    if (!productPick || productPick.score < 70) {
      unmatchedResources.push(resource.code);
      continue;
    }

    usedProducts.add(productPick.product.productUuid);
    if (spotPick) usedSpots.add(spotPick.spot.spotUuid);

    map[resource.code] = {
      productUuid: productPick.product.productUuid,
      spotUuid: spotPick?.spot.spotUuid,
      productName: productPick.product.name,
      spotName: spotPick?.spot.name,
      productScore: productPick.score,
      spotScore: spotPick?.score ?? 0,
    };
  }

  const depositProduct = pickDepositProduct(catalog.products);
  const depositSpot = pickDepositSpot(catalog.spots);

  if (depositProduct) {
    for (const entry of Object.values(map)) {
      if (!entry.depositProductUuid) {
        entry.depositProductUuid = depositProduct.productUuid;
      }
    }
  }

  const reservationProducts = catalog.products.filter(looksLikeReservationProduct);
  const unmatchedProducts = reservationProducts
    .filter((p) => !usedProducts.has(p.productUuid))
    .map((p) => p.name);

  return {
    map,
    depositSpotUuid: depositSpot?.spotUuid ?? null,
    depositSpotName: depositSpot?.name ?? null,
    depositProductUuid: depositProduct?.productUuid ?? null,
    depositProductName: depositProduct?.name ?? null,
    unmatchedResources,
    unmatchedProducts,
  };
}
