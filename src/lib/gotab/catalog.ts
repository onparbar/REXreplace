import { gotabGraphQL } from "./client";
import { getGoTabConfig } from "./config";

export type GoTabCatalogProduct = {
  productUuid: string;
  name: string;
  shortName?: string | null;
  description?: string | null;
  categoryName?: string | null;
};

export type GoTabCatalogSpot = {
  spotUuid: string;
  name: string;
  urlName?: string | null;
};

export type GoTabCatalog = {
  locationName: string;
  products: GoTabCatalogProduct[];
  spots: GoTabCatalogSpot[];
  fetchedAt: string;
};

const CATALOG_QUERY = `query GoTabCatalog($locationUuid: String!) {
  location(locationUuid: $locationUuid) {
    name
    products(first: 1000) {
      nodes {
        productUuid
        name
        shortName
        description
        category {
          name
        }
      }
    }
    spotsList {
      spotUuid
      name
      urlName
    }
  }
}`;

type CatalogResponse = {
  location: {
    name: string;
    products: {
      nodes: Array<{
        productUuid: string;
        name: string;
        shortName?: string | null;
        description?: string | null;
        category?: { name?: string | null } | null;
      }>;
    };
    spotsList: Array<{
      spotUuid: string;
      name: string;
      urlName?: string | null;
    }>;
  } | null;
};

/** Fallback when productsList pagination shape differs. */
const MENUS_QUERY = `query GoTabMenus($locationUuid: String!) {
  location(locationUuid: $locationUuid) {
    name
    availableMenusList {
      name
      availableCategoriesList {
        label
        availableProductsList {
          productUuid
          name
          shortName
          description
        }
      }
    }
    spotsList {
      spotUuid
      name
      urlName
    }
  }
}`;

export async function fetchGoTabCatalog(): Promise<GoTabCatalog> {
  const { locationUuid } = getGoTabConfig();

  try {
    const data = await gotabGraphQL<CatalogResponse>(CATALOG_QUERY, {
      locationUuid,
    });
    const loc = data.location;
    if (!loc) {
      throw new Error(`GoTab location not found: ${locationUuid}`);
    }

    return {
      locationName: loc.name,
      products: (loc.products?.nodes ?? []).map((p) => ({
        productUuid: p.productUuid,
        name: p.name,
        shortName: p.shortName,
        description: p.description,
        categoryName: p.category?.name ?? null,
      })),
      spots: (loc.spotsList ?? []).map((s) => ({
        spotUuid: s.spotUuid,
        name: s.name,
        urlName: s.urlName,
      })),
      fetchedAt: new Date().toISOString(),
    };
  } catch (primaryError) {
    const data = await gotabGraphQL<{
      location: {
        name: string;
        availableMenusList: Array<{
          name: string;
          availableCategoriesList: Array<{
            label: string;
            availableProductsList: Array<{
              productUuid: string;
              name: string;
              shortName?: string | null;
              description?: string | null;
            }>;
          }>;
        }>;
        spotsList: Array<{
          spotUuid: string;
          name: string;
          urlName?: string | null;
        }>;
      } | null;
    }>(MENUS_QUERY, { locationUuid });

    const loc = data.location;
    if (!loc) {
      throw primaryError instanceof Error
        ? primaryError
        : new Error("Failed to load GoTab catalog");
    }

    const byUuid = new Map<string, GoTabCatalogProduct>();
    for (const menu of loc.availableMenusList ?? []) {
      for (const cat of menu.availableCategoriesList ?? []) {
        for (const p of cat.availableProductsList ?? []) {
          if (!byUuid.has(p.productUuid)) {
            byUuid.set(p.productUuid, {
              productUuid: p.productUuid,
              name: p.name,
              shortName: p.shortName,
              description: p.description,
              categoryName: cat.label,
            });
          }
        }
      }
    }

    return {
      locationName: loc.name,
      products: [...byUuid.values()],
      spots: (loc.spotsList ?? []).map((s) => ({
        spotUuid: s.spotUuid,
        name: s.name,
        urlName: s.urlName,
      })),
      fetchedAt: new Date().toISOString(),
    };
  }
}
