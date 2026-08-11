export const VIP_MINIMUM_SPEND_CENTS = 50_000;
export const VIP_PACKAGE_PREFIX = "vip-package:";

export class VipPackageValidationError extends Error {}

export type VipCatalogItem = {
  code: string;
  label: string;
  unitPriceCents: number;
};

export type VipCatalog = {
  source: "event-host-api" | "event-host-snapshot";
  updatedAt: string;
  minimumSpendCents: number;
  platters: VipCatalogItem[];
  dessert: VipCatalogItem;
  miniGolf: VipCatalogItem;
  drinkCardIncrementCents: number;
  drinkCardMaximumCents: number;
};

export type VipPackageRequest = {
  platterOneCode: string;
  platterOneQuantity: number;
  platterTwoCode: string;
  platterTwoQuantity: number;
  dessertQuantity: number;
  miniGolfQuantity: number;
  drinkCardCents: number;
};

export type VipPackageLineItem = VipCatalogItem & {
  category: "platter" | "dessert" | "mini_golf" | "drink_card";
  quantity: number;
  totalCents: number;
};

export type VipPackage = {
  version: 1;
  minimumSpendCents: number;
  totalCents: number;
  catalogUpdatedAt: string;
  items: VipPackageLineItem[];
};

/** Verified against the EventHost add-on catalog on 2026-08-10. */
export const EVENT_HOST_VIP_CATALOG_SNAPSHOT: VipCatalog = {
  source: "event-host-snapshot",
  updatedAt: "2026-08-10T00:00:00.000Z",
  minimumSpendCents: VIP_MINIMUM_SPEND_CENTS,
  platters: [
    { code: "wings", label: "Wings", unitPriceCents: 12_000 },
    {
      code: "mozzarella-sticks",
      label: "Mozzarella Sticks",
      unitPriceCents: 12_000,
    },
    { code: "tater-kegs", label: "Tater Kegs", unitPriceCents: 12_000 },
    { code: "fry-platters", label: "Fry Platters", unitPriceCents: 7_500 },
    {
      code: "chicken-tenders",
      label: "Chicken Tenders",
      unitPriceCents: 12_000,
    },
    { code: "veggie-tray", label: "Veggie Tray", unitPriceCents: 7_500 },
  ],
  dessert: {
    code: "dessert-platter",
    label: "Dessert Platter",
    unitPriceCents: 12_000,
  },
  miniGolf: {
    code: "mini-golf",
    label: "Mini Golf",
    unitPriceCents: 900,
  },
  drinkCardIncrementCents: 2_500,
  drinkCardMaximumCents: 100_000,
};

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

export function buildVipPackage(
  request: VipPackageRequest,
  catalog: VipCatalog,
): VipPackage {
  if (!request.platterOneCode || !request.platterTwoCode) {
    throw new VipPackageValidationError("Choose two food platter types");
  }
  if (request.platterOneCode === request.platterTwoCode) {
    throw new VipPackageValidationError("Choose two different food platter types");
  }

  const platterOne = catalog.platters.find(
    (item) => item.code === request.platterOneCode,
  );
  const platterTwo = catalog.platters.find(
    (item) => item.code === request.platterTwoCode,
  );
  if (!platterOne || !platterTwo) {
    throw new VipPackageValidationError("Unknown food platter choice");
  }

  const platterOneQuantity = integerInRange(
    request.platterOneQuantity,
    "First platter quantity",
    1,
    10,
  );
  const platterTwoQuantity = integerInRange(
    request.platterTwoQuantity,
    "Second platter quantity",
    1,
    10,
  );
  const dessertQuantity = integerInRange(
    request.dessertQuantity,
    "Dessert platter quantity",
    0,
    10,
  );
  const miniGolfQuantity = integerInRange(
    request.miniGolfQuantity,
    "Mini golf quantity",
    0,
    100,
  );
  const drinkCardCents = integerInRange(
    request.drinkCardCents,
    "Drink card amount",
    0,
    catalog.drinkCardMaximumCents,
  );
  if (drinkCardCents % catalog.drinkCardIncrementCents !== 0) {
    throw new VipPackageValidationError(
      "Drink card amount is not a valid increment",
    );
  }

  const items: VipPackageLineItem[] = [
    {
      ...platterOne,
      category: "platter",
      quantity: platterOneQuantity,
      totalCents: platterOne.unitPriceCents * platterOneQuantity,
    },
    {
      ...platterTwo,
      category: "platter",
      quantity: platterTwoQuantity,
      totalCents: platterTwo.unitPriceCents * platterTwoQuantity,
    },
  ];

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
      quantity: 1,
      unitPriceCents: drinkCardCents,
      totalCents: drinkCardCents,
    });
  }

  const totalCents = items.reduce((total, item) => total + item.totalCents, 0);
  if (totalCents < catalog.minimumSpendCents) {
    throw new VipPackageValidationError(
      "VIP packages require a $500 minimum spend",
    );
  }

  return {
    version: 1,
    minimumSpendCents: catalog.minimumSpendCents,
    totalCents,
    catalogUpdatedAt: catalog.updatedAt,
    items,
  };
}

export function encodeVipPackage(vipPackage: VipPackage): string {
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

export function vipPackageRequestTotalCents(
  request: VipPackageRequest,
  catalog: VipCatalog,
): number {
  const platterOne = catalog.platters.find(
    (item) => item.code === request.platterOneCode,
  );
  const platterTwo = catalog.platters.find(
    (item) => item.code === request.platterTwoCode,
  );
  const quantity = (value: number) =>
    Number.isInteger(value) && value > 0 ? value : 0;
  return (
    (platterOne?.unitPriceCents ?? 0) * quantity(request.platterOneQuantity) +
    (platterTwo?.unitPriceCents ?? 0) * quantity(request.platterTwoQuantity) +
    catalog.dessert.unitPriceCents * quantity(request.dessertQuantity) +
    catalog.miniGolf.unitPriceCents * quantity(request.miniGolfQuantity) +
    Math.max(0, request.drinkCardCents || 0)
  );
}
