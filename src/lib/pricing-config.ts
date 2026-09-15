export const KARAOKE_PRICING_CODES = ["DI", "GR", "OR", "P", "RR"] as const;

export type KaraokePricingCode = (typeof KARAOKE_PRICING_CODES)[number];

export type KaraokeRoomPricing = {
  weekdayHourlyCents: number;
  weekendHourlyCents: number;
};

export type VenuePricingConfig = {
  version: 1;
  karaoke: Record<KaraokePricingCode, KaraokeRoomPricing>;
  vip: {
    minimumSpendCents: number;
    salesTaxBasisPoints: number;
    gratuityBasisPoints: number;
    platters: Array<{
      code: string;
      label: string;
      unitPriceCents: number;
    }>;
    dessert: {
      code: string;
      label: string;
      unitPriceCents: number;
    };
    miniGolf: {
      code: string;
      label: string;
      unitPriceCents: number;
    };
    drinkCardIncrementCents: number;
    drinkCardMaximumCents: number;
  };
};

export type VenuePricingSnapshot = {
  config: VenuePricingConfig;
  revision: string | null;
  updatedAt: string | null;
};

export const DEFAULT_VENUE_PRICING: VenuePricingConfig = {
  version: 1,
  karaoke: {
    DI: { weekdayHourlyCents: 3_900, weekendHourlyCents: 7_900 },
    GR: { weekdayHourlyCents: 3_900, weekendHourlyCents: 7_900 },
    OR: { weekdayHourlyCents: 3_500, weekendHourlyCents: 6_900 },
    P: { weekdayHourlyCents: 3_500, weekendHourlyCents: 6_900 },
    RR: { weekdayHourlyCents: 3_500, weekendHourlyCents: 6_900 },
  },
  vip: {
    minimumSpendCents: 50_000,
    salesTaxBasisPoints: 675,
    gratuityBasisPoints: 2_000,
    platters: [
      {
        code: "chicken-tenders",
        label: "Chicken Tenders",
        unitPriceCents: 12_000,
      },
      {
        code: "mozzarella-sticks",
        label: "Mozzarella Sticks",
        unitPriceCents: 12_000,
      },
      { code: "tater-kegs", label: "Tater Kegs", unitPriceCents: 12_000 },
      { code: "wings", label: "Wings", unitPriceCents: 12_000 },
      {
        code: "fry-platters",
        label: "Fry Platters",
        unitPriceCents: 7_500,
      },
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
    drinkCardIncrementCents: 5_000,
    drinkCardMaximumCents: 100_000,
  },
};

const REQUIRED_PLATTER_CODES = DEFAULT_VENUE_PRICING.vip.platters.map(
  (item) => item.code,
);

function validInteger(
  value: unknown,
  label: string,
  minimum: number,
  maximum: number,
): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < minimum ||
    value > maximum
  ) {
    throw new Error(`${label} must be between ${minimum} and ${maximum}`);
  }
  return value;
}

function validCatalogItem(
  value: unknown,
  expectedCode: string,
  expectedLabel: string,
): { code: string; label: string; unitPriceCents: number } {
  const item = value as Record<string, unknown> | null;
  if (!item || item.code !== expectedCode) {
    throw new Error(`Missing VIP item ${expectedLabel}`);
  }
  return {
    code: expectedCode,
    label: expectedLabel,
    unitPriceCents: validInteger(
      item.unitPriceCents,
      `${expectedLabel} price`,
      0,
      1_000_000,
    ),
  };
}

export function cloneVenuePricingConfig(
  config: VenuePricingConfig,
): VenuePricingConfig {
  return {
    version: 1,
    karaoke: Object.fromEntries(
      KARAOKE_PRICING_CODES.map((code) => [code, { ...config.karaoke[code] }]),
    ) as VenuePricingConfig["karaoke"],
    vip: {
      ...config.vip,
      platters: config.vip.platters.map((item) => ({ ...item })),
      dessert: { ...config.vip.dessert },
      miniGolf: { ...config.vip.miniGolf },
    },
  };
}

export function validateVenuePricingConfig(
  value: unknown,
): VenuePricingConfig {
  const input = value as Partial<VenuePricingConfig> | null;
  if (!input || input.version !== 1 || !input.karaoke || !input.vip) {
    throw new Error("Pricing settings are not in a supported format");
  }

  const karaoke = Object.fromEntries(
    KARAOKE_PRICING_CODES.map((code) => {
      const room = input.karaoke?.[code] as Partial<KaraokeRoomPricing> | undefined;
      if (!room) throw new Error(`Missing karaoke pricing for ${code}`);
      return [
        code,
        {
          weekdayHourlyCents: validInteger(
            room.weekdayHourlyCents,
            `${code} weekday hourly price`,
            100,
            1_000_000,
          ),
          weekendHourlyCents: validInteger(
            room.weekendHourlyCents,
            `${code} Friday-Saturday hourly price`,
            100,
            1_000_000,
          ),
        },
      ];
    }),
  ) as VenuePricingConfig["karaoke"];

  const inputPlatters = Array.isArray(input.vip.platters)
    ? input.vip.platters
    : [];
  const platters = REQUIRED_PLATTER_CODES.map((code) => {
    const defaultItem = DEFAULT_VENUE_PRICING.vip.platters.find(
      (item) => item.code === code,
    )!;
    return validCatalogItem(
      inputPlatters.find((item) => item?.code === code),
      code,
      defaultItem.label,
    );
  });

  return {
    version: 1,
    karaoke,
    vip: {
      minimumSpendCents: validInteger(
        input.vip.minimumSpendCents,
        "VIP minimum spend",
        100,
        10_000_000,
      ),
      salesTaxBasisPoints: validInteger(
        input.vip.salesTaxBasisPoints,
        "Sales tax",
        0,
        5_000,
      ),
      gratuityBasisPoints: validInteger(
        input.vip.gratuityBasisPoints,
        "VIP gratuity",
        0,
        5_000,
      ),
      platters,
      dessert: validCatalogItem(
        input.vip.dessert,
        DEFAULT_VENUE_PRICING.vip.dessert.code,
        DEFAULT_VENUE_PRICING.vip.dessert.label,
      ),
      miniGolf: validCatalogItem(
        input.vip.miniGolf,
        DEFAULT_VENUE_PRICING.vip.miniGolf.code,
        DEFAULT_VENUE_PRICING.vip.miniGolf.label,
      ),
      drinkCardIncrementCents: validInteger(
        input.vip.drinkCardIncrementCents,
        "Prepaid drink card increment",
        100,
        100_000,
      ),
      drinkCardMaximumCents: validInteger(
        input.vip.drinkCardMaximumCents,
        "Prepaid drink card maximum",
        100,
        10_000_000,
      ),
    },
  };
}
