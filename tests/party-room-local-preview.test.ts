import { afterEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ admin: vi.fn(() => { throw new Error("Unexpected shared database access"); }) }));
vi.mock("@/lib/supabase/env", () => ({ isSupabaseConfigured: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.admin }));
import { getVenuePricingSnapshot, saveVenuePricingConfig } from "@/lib/pricing-config-store";
import { cloneVenuePricingConfig, PARTY_ROOM_PREVIEW_PRICING } from "@/lib/pricing-config";
afterEach(() => vi.unstubAllEnvs());

it("reads and saves local preview settings without accessing the configured production database", async () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEXT_PUBLIC_PARTY_ROOM_PRICING_PREVIEW", "1");
  const before = await getVenuePricingSnapshot();
  expect(before.config).toEqual(PARTY_ROOM_PREVIEW_PRICING);
  const changed = cloneVenuePricingConfig(before.config);
  changed.karaoke.P.weekdayTotalsCents![1] = 7100;
  const saved = await saveVenuePricingConfig(changed, before.revision);
  expect((await getVenuePricingSnapshot()).config.karaoke.P.weekdayTotalsCents![1]).toBe(7100);
  await expect(saveVenuePricingConfig(changed, before.revision)).rejects.toThrow("another session");
  expect(saved.revision).not.toBe(before.revision);
  expect(mocks.admin).not.toHaveBeenCalled();
});
