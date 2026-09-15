import "server-only";

import { getVenuePricingSnapshot } from "@/lib/pricing-config-store";
import {
  vipCatalogFromVenuePricing,
  type VipCatalog,
} from "@/lib/vip-package";

/**
 * VIP pricing is managed here so the customer quote, GoTab charge,
 * modification flow, and kitchen-prep payload all use one saved revision.
 */
export async function getVipCatalog(): Promise<VipCatalog> {
  const snapshot = await getVenuePricingSnapshot();
  return vipCatalogFromVenuePricing(snapshot.config, snapshot.updatedAt);
}
