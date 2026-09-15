import {
  DEFAULT_VENUE_PRICING,
  type VenuePricingConfig,
} from "@/lib/pricing-config";
import { formatMoney } from "@/lib/format";

export const VIP_MINIMUM_SPEND_CENTS =
  DEFAULT_VENUE_PRICING.vip.minimumSpendCents;
export const VIP_PACKAGE_PREFIX = "vip-package:";
export const VIP_DRINK_CARD_UNIT_CENTS =
  DEFAULT_VENUE_PRICING.vip.drinkCardIncrementCents;
export const VIP_MINI_GOLF_BUNDLE_QUANTITY = 16;
export const VIP_SALES_TAX_BASIS_POINTS =
  DEFAULT_VENUE_PRICING.vip.salesTaxBasisPoints;
export const VIP_GRATUITY_BASIS_POINTS =
  DEFAULT_VENUE_PRICING.vip.gratuityBasisPoints;

export class VipPackageValidationError extends Error {}

export type VipCatalogItem = {
  code: string;
  label: string;
  unitPriceCents: number;
};

export type VipCatalog = {
  source: "event-host-api" | "event-host-snapshot" | "pricing-admin";
  updatedAt: string;
  minimumSpendCents: number;
  salesTaxBasisPoints: number;
  gratuityBasisPoints: number;
  platters: VipCatalogItem[];
  dessert: VipCatalogItem;
  miniGolf: VipCatalogItem;
  drinkCardIncrementCents: number;
  drinkCardMaximumCents: number;
};

export type VipPackageRequest = {
  foodItems?: VipFoodSelection[];
  /** Legacy fields kept so an already-open checkout can still be submitted. */
  platterOneCode?: string;
  platterOneQuantity?: number;
  platterTwoCode?: string;
  platterTwoQuantity?: number;
  dessertQuantity: number;
  miniGolfQuantity: number;
  drinkCardCents: number;
};

export type VipFoodSelection = {
  code: string;
  quantity: number;
};

export type VipPackageLineItem = VipCatalogItem & {
  category: "platter" | "dessert" | "mini_golf" | "drink_card";
  quantity: number;
  totalCents: number;
};

export type VipPackage = {
  version: 1;
  minimumSpendCents: number;
  spendSubtotalCents?: number;
  taxableSubtotalCents?: number;
  salesTaxCents?: number;
  gratuityCents?: number;
  salesTaxBasisPoints?: number;
  gratuityBasisPoints?: number;
  totalCents: number;
  catalogUpdatedAt: string;
  items: VipPackageLineItem[];
};

export type VipPackageQuote = {
  spendSubtotalCents: number;
  taxableSubtotalCents: number;
  salesTaxCents: number;
  gratuityCents: number;
  totalCents: number;
};

export type VipPackageIncrease = {
  package: VipPackage;
  addedItems: VipPackageLineItem[];
  addedSpendCents: number;
  addedTaxableCents: number;
  addedSalesTaxCents: number;
  addedGratuityCents: number;
  additionalAmountCents: number;
};

/** Verified against the EventHost add-on catalog on 2026-08-10. */
export const EVENT_HOST_VIP_CATALOG_SNAPSHOT: VipCatalog = {
  source: "event-host-snapshot",
  updatedAt: "2026-08-10T00:00:00.000Z",
  minimumSpendCents: DEFAULT_VENUE_PRICING.vip.minimumSpendCents,
  salesTaxBasisPoints: DEFAULT_VENUE_PRICING.vip.salesTaxBasisPoints,
  gratuityBasisPoints: DEFAULT_VENUE_PRICING.vip.gratuityBasisPoints,
  platters: DEFAULT_VENUE_PRICING.vip.platters.map((item) => ({ ...item })),
  dessert: { ...DEFAULT_VENUE_PRICING.vip.dessert },
  miniGolf: { ...DEFAULT_VENUE_PRICING.vip.miniGolf },
  drinkCardIncrementCents:
    DEFAULT_VENUE_PRICING.vip.drinkCardIncrementCents,
  drinkCardMaximumCents: DEFAULT_VENUE_PRICING.vip.drinkCardMaximumCents,
};

export function vipCatalogFromVenuePricing(
  pricing: VenuePricingConfig,
  updatedAt?: string | null,
): VipCatalog {
  return {
    source: "pricing-admin",
    updatedAt: updatedAt ?? "default",
    minimumSpendCents: pricing.vip.minimumSpendCents,
    salesTaxBasisPoints: pricing.vip.salesTaxBasisPoints,
    gratuityBasisPoints: pricing.vip.gratuityBasisPoints,
    platters: pricing.vip.platters.map((item) => ({ ...item })),
    dessert: { ...pricing.vip.dessert },
    miniGolf: { ...pricing.vip.miniGolf },
    drinkCardIncrementCents: pricing.vip.drinkCardIncrementCents,
    drinkCardMaximumCents: pricing.vip.drinkCardMaximumCents,
  };
}

function integerInRange(
  value: number,
  label: string,
  minimum: number,
  maximum: number,
): number {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new VipPackageValidationError(
      `${label} must be between ${minimum} and ${maximum}`,
    );
  }
  return value;
}

function requestedFoodItems(request: VipPackageRequest): VipFoodSelection[] {
  if (Array.isArray(request.foodItems)) return request.foodItems;

  return [
    {
      code: request.platterOneCode ?? "",
      quantity: request.platterOneQuantity ?? 0,
    },
    {
      code: request.platterTwoCode ?? "",
      quantity: request.platterTwoQuantity ?? 0,
    },
  ].filter((item) => Boolean(item.code));
}

function aggregateFoodItems(
  request: VipPackageRequest,
  validateQuantities: boolean,
): VipFoodSelection[] {
  const quantities = new Map<string, number>();
  for (const item of requestedFoodItems(request)) {
    const quantity = validateQuantities
      ? integerInRange(item.quantity, "Food platter quantity", 1, 10)
      : Number.isInteger(item.quantity) && item.quantity > 0
        ? item.quantity
        : 0;
    if (!item.code || quantity === 0) continue;
    quantities.set(item.code, (quantities.get(item.code) ?? 0) + quantity);
  }
  return [...quantities].map(([code, quantity]) => ({ code, quantity }));
}

export function buildVipPackage(
  request: VipPackageRequest,
  catalog: VipCatalog,
): VipPackage {
  const foodSelections = aggregateFoodItems(request, true);
  const totalFoodQuantity = foodSelections.reduce(
    (total, item) => total + item.quantity,
    0,
  );
  if (totalFoodQuantity > 20) {
    throw new VipPackageValidationError(
      "Food platter quantity cannot exceed 20",
    );
  }

  const foodItems = foodSelections.map((selection) => {
    const item = catalog.platters.find(
      (catalogItem) => catalogItem.code === selection.code,
    );
    if (!item) {
      throw new VipPackageValidationError("Unknown food platter choice");
    }
    return {
      ...item,
      category: "platter" as const,
      quantity: selection.quantity,
      totalCents: item.unitPriceCents * selection.quantity,
    };
  });
  const dessertQuantity = integerInRange(
    request.dessertQuantity,
    "Dessert platter quantity",
    0,
    10,
  );
  const miniGolfQuantity = request.miniGolfQuantity;
  if (
    miniGolfQuantity !== 0 &&
    miniGolfQuantity !== VIP_MINI_GOLF_BUNDLE_QUANTITY
  ) {
    throw new VipPackageValidationError(
      `Mini golf must be selected as a ${VIP_MINI_GOLF_BUNDLE_QUANTITY}-pass bundle`,
    );
  }
  const drinkCardCents = integerInRange(
    request.drinkCardCents,
    "Drink card amount",
    0,
    catalog.drinkCardMaximumCents,
  );
  if (drinkCardCents % catalog.drinkCardIncrementCents !== 0) {
    const incrementLabel =
      catalog.drinkCardIncrementCents % 100 === 0
        ? `$${catalog.drinkCardIncrementCents / 100}`
        : formatMoney(catalog.drinkCardIncrementCents);
    throw new VipPackageValidationError(
      `Prepaid drink cards must be selected in ${incrementLabel} increments`,
    );
  }

  const items: VipPackageLineItem[] = [...foodItems];

  if (dessertQuantity > 0) {
    items.push({
      ...catalog.dessert,
      category: "dessert",
      quantity: dessertQuantity,
      totalCents: catalog.dessert.unitPriceCents * dessertQuantity,
    });
  }
  if (miniGolfQuantity > 0) {
    items.push({
      ...catalog.miniGolf,
      category: "mini_golf",
      quantity: miniGolfQuantity,
      totalCents: catalog.miniGolf.unitPriceCents * miniGolfQuantity,
    });
  }
  if (drinkCardCents > 0) {
    items.push({
      code: "prepaid-drink-card",
      label: "Prepaid Drink Card",
      category: "drink_card",
      quantity: drinkCardCents / catalog.drinkCardIncrementCents,
      unitPriceCents: catalog.drinkCardIncrementCents,
      totalCents: drinkCardCents,
    });
  }

  const quote = vipPackageRequestQuote(request, catalog);
  if (quote.spendSubtotalCents < catalog.minimumSpendCents) {
    throw new VipPackageValidationError(
      `VIP packages require a ${formatMoney(catalog.minimumSpendCents)} minimum spend`,
    );
  }

  return {
    version: 1,
    minimumSpendCents: catalog.minimumSpendCents,
    ...quote,
    salesTaxBasisPoints: catalog.salesTaxBasisPoints,
    gratuityBasisPoints: catalog.gratuityBasisPoints,
    catalogUpdatedAt: catalog.updatedAt,
    items,
  };
}

export function encodeVipPackage(
  vipPackage: VipPackage,
): `vip-package:${string}` {
  return `${VIP_PACKAGE_PREFIX}${JSON.stringify(vipPackage)}`;
}

export function parseVipPackage(value: string | null | undefined): VipPackage | null {
  if (!value?.startsWith(VIP_PACKAGE_PREFIX)) return null;
  try {
    const parsed = JSON.parse(value.slice(VIP_PACKAGE_PREFIX.length)) as VipPackage;
    if (
      parsed.version !== 1 ||
      !Number.isInteger(parsed.totalCents) ||
      !Array.isArray(parsed.items)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function packageItemKey(item: Pick<VipPackageLineItem, "category" | "code">) {
  return `${item.category}:${item.code}`;
}

export function vipPackageToRequest(vipPackage: VipPackage): VipPackageRequest {
  const foodItems = vipPackage.items
    .filter((item) => item.category === "platter")
    .map((item) => ({ code: item.code, quantity: item.quantity }));
  const dessertQuantity = vipPackage.items
    .filter((item) => item.category === "dessert")
    .reduce((total, item) => total + item.quantity, 0);
  const miniGolfQuantity = vipPackage.items
    .filter((item) => item.category === "mini_golf")
    .reduce((total, item) => total + item.quantity, 0);
  const drinkCardCents = vipPackage.items
    .filter((item) => item.category === "drink_card")
    .reduce((total, item) => total + item.totalCents, 0);

  return {
    foodItems,
    dessertQuantity,
    miniGolfQuantity,
    drinkCardCents,
  };
}

/**
 * Builds an updated VIP package without repricing items the guest already paid
 * for. Every existing quantity is a floor; only positive additions are billed.
 */
export function buildVipPackageIncrease(
  current: VipPackage,
  request: VipPackageRequest,
  catalog: VipCatalog,
): VipPackageIncrease {
  const requestedQuantities = new Map<string, number>();
  for (const item of aggregateFoodItems(request, false)) {
    requestedQuantities.set(`platter:${item.code}`, item.quantity);
  }
  requestedQuantities.set("dessert:dessert-platter", request.dessertQuantity);
  requestedQuantities.set("mini_golf:mini-golf", request.miniGolfQuantity);
  requestedQuantities.set(
    "drink_card:prepaid-drink-card",
    request.drinkCardCents / catalog.drinkCardIncrementCents,
  );
  for (const item of current.items) {
    if ((requestedQuantities.get(packageItemKey(item)) ?? 0) < item.quantity) {
      throw new VipPackageValidationError(
        "Existing VIP package items and quantities cannot be reduced",
      );
    }
  }

  const currentDrinkCardCents = current.items
    .filter((item) => item.category === "drink_card")
    .reduce((total, item) => total + item.totalCents, 0);
  const historicalPlatters = current.items
    .filter(
      (item) =>
        item.category === "platter" &&
        !catalog.platters.some((catalogItem) => catalogItem.code === item.code),
    )
    .map(({ code, label, unitPriceCents }) => ({
      code,
      label,
      unitPriceCents,
    }));
  const validationCatalog: VipCatalog = {
    ...catalog,
    platters: [...catalog.platters, ...historicalPlatters],
    drinkCardMaximumCents: Math.max(
      catalog.drinkCardMaximumCents,
      currentDrinkCardCents,
    ),
  };
  const requested = buildVipPackage(request, validationCatalog);
  const currentByKey = new Map(
    current.items.map((item) => [packageItemKey(item), item]),
  );

  let addedSpendCents = 0;
  let addedTaxableCents = 0;
  const addedItems: VipPackageLineItem[] = [];
  const nextItems = current.items.map((item) => ({ ...item }));

  for (const requestedItem of requested.items) {
    const key = packageItemKey(requestedItem);
    const currentItem = currentByKey.get(key);
    const addedQuantity = requestedItem.quantity - (currentItem?.quantity ?? 0);
    if (addedQuantity <= 0) continue;
    if (
      requestedItem.category === "platter" &&
      !catalog.platters.some((item) => item.code === requestedItem.code)
    ) {
      throw new VipPackageValidationError(
        `${requestedItem.label} is no longer available to add`,
      );
    }

    const addedTotalCents = addedQuantity * requestedItem.unitPriceCents;
    addedItems.push({
      ...requestedItem,
      quantity: addedQuantity,
      totalCents: addedTotalCents,
    });
    addedSpendCents += addedTotalCents;
    if (requestedItem.category !== "mini_golf") {
      addedTaxableCents += addedTotalCents;
    }

    const existingIndex = nextItems.findIndex(
      (item) => packageItemKey(item) === key,
    );
    if (existingIndex >= 0) {
      const existing = nextItems[existingIndex];
      const quantity = existing.quantity + addedQuantity;
      const totalCents = existing.totalCents + addedTotalCents;
      nextItems[existingIndex] = {
        ...existing,
        quantity,
        totalCents,
        unitPriceCents: Math.round(totalCents / quantity),
      };
    } else {
      nextItems.push({
        ...requestedItem,
        quantity: addedQuantity,
        totalCents: addedTotalCents,
      });
    }
  }

  if (addedSpendCents <= 0) {
    throw new VipPackageValidationError(
      "Add at least one new VIP package item before continuing",
    );
  }

  const addedSalesTaxCents = percentageCents(
    addedTaxableCents,
    catalog.salesTaxBasisPoints,
  );
  const addedGratuityCents = percentageCents(
    addedSpendCents,
    catalog.gratuityBasisPoints,
  );
  const additionalAmountCents =
    addedSpendCents + addedSalesTaxCents + addedGratuityCents;
  const currentSpendCents =
    current.spendSubtotalCents ??
    current.items.reduce((total, item) => total + item.totalCents, 0);
  const currentTaxableCents =
    current.taxableSubtotalCents ??
    current.items
      .filter((item) => item.category !== "mini_golf")
      .reduce((total, item) => total + item.totalCents, 0);

  return {
    package: {
      version: 1,
      minimumSpendCents: current.minimumSpendCents,
      spendSubtotalCents: currentSpendCents + addedSpendCents,
      taxableSubtotalCents: currentTaxableCents + addedTaxableCents,
      salesTaxCents: (current.salesTaxCents ?? 0) + addedSalesTaxCents,
      gratuityCents: (current.gratuityCents ?? 0) + addedGratuityCents,
      salesTaxBasisPoints: catalog.salesTaxBasisPoints,
      gratuityBasisPoints: catalog.gratuityBasisPoints,
      totalCents: current.totalCents + additionalAmountCents,
      catalogUpdatedAt: catalog.updatedAt,
      items: nextItems,
    },
    addedItems,
    addedSpendCents,
    addedTaxableCents,
    addedSalesTaxCents,
    addedGratuityCents,
    additionalAmountCents,
  };
}

export function vipPackageRequestTotalCents(
  request: VipPackageRequest,
  catalog: VipCatalog,
): number {
  return vipPackageRequestQuote(request, catalog).spendSubtotalCents;
}

function percentageCents(valueCents: number, basisPoints: number): number {
  return Math.round((valueCents * basisPoints) / 10_000);
}

export function vipPackageRequestQuote(
  request: VipPackageRequest,
  catalog: VipCatalog,
): VipPackageQuote {
  const quantity = (value: number) =>
    Number.isInteger(value) && value > 0 ? value : 0;
  const foodSubtotalCents = aggregateFoodItems(request, false).reduce(
    (total, selection) => {
      const platter = catalog.platters.find(
        (item) => item.code === selection.code,
      );
      return total + (platter?.unitPriceCents ?? 0) * selection.quantity;
    },
    0,
  );
  const taxableSubtotalCents =
    foodSubtotalCents +
    catalog.dessert.unitPriceCents * quantity(request.dessertQuantity) +
    Math.max(0, request.drinkCardCents || 0);
  const spendSubtotalCents =
    taxableSubtotalCents +
    catalog.miniGolf.unitPriceCents * quantity(request.miniGolfQuantity);
  const salesTaxCents = percentageCents(
    taxableSubtotalCents,
    catalog.salesTaxBasisPoints,
  );
  const gratuityCents = percentageCents(
    spendSubtotalCents,
    catalog.gratuityBasisPoints,
  );
  return {
    spendSubtotalCents,
    taxableSubtotalCents,
    salesTaxCents,
    gratuityCents,
    totalCents: spendSubtotalCents + salesTaxCents + gratuityCents,
  };
}
