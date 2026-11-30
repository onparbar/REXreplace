import "server-only";

import {
  cloneVenuePricingConfig,
  DEFAULT_VENUE_PRICING,
  PARTY_ROOM_PREVIEW_PRICING,
  isLocalPartyPricingPreview,
  type VenuePricingSnapshot,
  validateVenuePricingConfig,
} from "@/lib/pricing-config";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";

const EVENT_TYPE = "venue_pricing_config_v1";
const TARGET_ID = "onpar-pricing";

let demoSnapshot: VenuePricingSnapshot = {
  config: cloneVenuePricingConfig(DEFAULT_VENUE_PRICING),
  revision: null,
  updatedAt: null,
};

let localPreviewSnapshot: VenuePricingSnapshot = {
  config: cloneVenuePricingConfig(PARTY_ROOM_PREVIEW_PRICING),
  revision: null,
  updatedAt: null,
};

type StoredPricingPayload = {
  schemaVersion?: number;
  config?: unknown;
  updatedAt?: unknown;
};

export class PricingRevisionConflictError extends Error {}

export async function getVenuePricingSnapshot(): Promise<VenuePricingSnapshot> {
  if (isLocalPartyPricingPreview()) {
    return { ...localPreviewSnapshot, config: cloneVenuePricingConfig(localPreviewSnapshot.config) };
  }
  if (!isSupabaseConfigured()) {
    return {
      ...demoSnapshot,
      config: cloneVenuePricingConfig(demoSnapshot.config),
    };
  }

  const { data, error } = await createAdminClient()
    .from("gotab_webhook_events")
    .select("id, payload, created_at")
    .eq("event_type", EVENT_TYPE)
    .eq("target_id", TARGET_ID)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw new Error(`Pricing settings could not be loaded: ${error.message}`);
  if (!data) {
    return {
      config: cloneVenuePricingConfig(DEFAULT_VENUE_PRICING),
      revision: null,
      updatedAt: null,
    };
  }

  const payload = (data.payload ?? {}) as StoredPricingPayload;
  if (payload.schemaVersion !== 1 || !payload.config) {
    throw new Error("The latest pricing settings revision is invalid");
  }

  return {
    config: validateVenuePricingConfig(payload.config),
    revision: data.id,
    updatedAt:
      typeof payload.updatedAt === "string" ? payload.updatedAt : data.created_at,
  };
}

export async function saveVenuePricingConfig(
  value: unknown,
  expectedRevision: string | null,
): Promise<VenuePricingSnapshot> {
  const config = validateVenuePricingConfig(value);
  const current = await getVenuePricingSnapshot();
  if (current.revision !== expectedRevision) {
    throw new PricingRevisionConflictError(
      "Pricing changed in another session. Reload before saving again.",
    );
  }

  const updatedAt = new Date().toISOString();
  if (isLocalPartyPricingPreview()) {
    localPreviewSnapshot = { config: cloneVenuePricingConfig(config), revision: crypto.randomUUID(), updatedAt };
    return { ...localPreviewSnapshot, config: cloneVenuePricingConfig(config) };
  }
  if (!isSupabaseConfigured()) {
    demoSnapshot = {
      config: cloneVenuePricingConfig(config),
      revision: crypto.randomUUID(),
      updatedAt,
    };
    return {
      ...demoSnapshot,
      config: cloneVenuePricingConfig(demoSnapshot.config),
    };
  }

  const { data, error } = await createAdminClient()
    .from("gotab_webhook_events")
    .insert({
      event_type: EVENT_TYPE,
      target_id: TARGET_ID,
      payload: {
        schemaVersion: 1,
        config,
        updatedAt,
      },
      signature_valid: true,
      processed_at: updatedAt,
    })
    .select("id, created_at")
    .single();

  if (error) throw new Error(`Pricing settings could not be saved: ${error.message}`);
  return {
    config,
    revision: data.id,
    updatedAt,
  };
}
