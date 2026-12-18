import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { adsAllowedNow } from "@/components/ads/AdsConsent";

let stored: string | null;
beforeEach(() => {
  stored = null;
  vi.stubGlobal("window", {});
  vi.stubGlobal("navigator", {});
  vi.stubGlobal("localStorage", { getItem: () => stored });
});
afterEach(() => vi.unstubAllGlobals());

it.each([null, "garbage", JSON.stringify({ choice: "granted", expires: 0 }), JSON.stringify({ choice: "denied", expires: Date.now() + 100000 })])("does not assume consent from missing, invalid, expired or declined preferences: %s", value => {
  stored = value;
  expect(adsAllowedNow()).toBe(false);
});
it("honors explicit current permission and revocation at reporting time", () => {
  stored = JSON.stringify({ choice: "granted", expires: Date.now() + 100000 });
  expect(adsAllowedNow()).toBe(true);
  stored = JSON.stringify({ choice: "denied", expires: Date.now() + 100000 });
  expect(adsAllowedNow()).toBe(false);
});
it("honors Global Privacy Control over a saved permission", () => {
  stored = JSON.stringify({ choice: "granted", expires: Date.now() + 100000 });
  vi.stubGlobal("navigator", { globalPrivacyControl: true });
  expect(adsAllowedNow()).toBe(false);
});
it("fails closed if preference storage is blocked", () => {
  vi.stubGlobal("localStorage", { getItem: () => { throw new Error("Blocked"); } });
  expect(adsAllowedNow()).toBe(false);
});
