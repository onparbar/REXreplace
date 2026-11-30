import { mkdir, writeFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";
import nextEnv from "@next/env";
import {
  cloneVenuePricingConfig,
  DEFAULT_VENUE_PRICING,
  PARTY_ROOM_PREVIEW_PRICING,
  validateVenuePricingConfig,
} from "../src/lib/pricing-config.ts";

nextEnv.loadEnvConfig(process.cwd(), false, { info() {}, error() {} });
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error("Supabase server configuration is required");
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const eventType = "venue_pricing_config_v1";
const targetId = "onpar-pricing";
async function latest() {
  const { data, error } = await db.from("gotab_webhook_events")
    .select("id,payload,created_at").eq("event_type", eventType).eq("target_id", targetId)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  if (data && (data.payload?.schemaVersion !== 1 || !data.payload?.config)) {
    throw new Error("Stored pricing is invalid; refusing to replace it");
  }
  return data;
}
const before = await latest();
const current = before ? validateVenuePricingConfig(before.payload.config) : cloneVenuePricingConfig(DEFAULT_VENUE_PRICING);
const config = validateVenuePricingConfig({
  ...current,
  karaoke: cloneVenuePricingConfig(PARTY_ROOM_PREVIEW_PRICING).karaoke,
  sundayUsesWeekendRates: true,
  partyRoomExtras: { bowlingPinCents: 2900, salesTaxBasisPoints: current.vip.salesTaxBasisPoints },
});
console.log(JSON.stringify({ mode: process.argv.includes("--apply") ? "publish" : "dry-run", config }, null, 2));
if (!process.argv.includes("--apply")) process.exit(0);
if (JSON.stringify(current) === JSON.stringify(config)) {
  console.log("Approved pricing is already published; no revision added.");
  process.exit(0);
}
await mkdir(".data/pricing-releases", { recursive: true });
await writeFile(`.data/pricing-releases/before-${Date.now()}.json`, JSON.stringify({ revision: before?.id ?? null, config: current }, null, 2), { mode: 0o600 });
if ((await latest())?.id !== before?.id) throw new Error("Pricing changed during review; rerun before publishing");
const updatedAt = new Date().toISOString();
const { data, error } = await db.from("gotab_webhook_events").insert({
  event_type: eventType,
  target_id: targetId,
  payload: { schemaVersion: 1, config, updatedAt, release: "daniel-party-room-pricing-2026-11" },
  signature_valid: true,
  processed_at: updatedAt,
}).select("id").single();
if (error) throw error;
const after = await latest();
if (after?.id !== data.id || JSON.stringify(validateVenuePricingConfig(after.payload.config)) !== JSON.stringify(config)) {
  throw new Error("Pricing read-back did not match; inspect the release before retrying");
}
console.log(`Published and verified pricing revision ${data.id}. Existing reservations and VIP prices were not changed.`);
