import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isApnsConfigured, sendCleaningPush, type CleaningPush } from "@/lib/staff-push/apns";

let privateKey: string;
let publicKey: CryptoKey;
let productionPrivateKey: string;
let productionPublicKey: CryptoKey;
const token = "a1".repeat(32);
const alert: CleaningPush = {
  id: "cleaning-alert-1", resourceName: "Purple Room", resourceCode: "P",
  endedAt: "2026-10-30T20:00:00Z", deadlineAt: "2026-10-30T20:20:00Z", guestReadyAt: null,
};
const fetchMock = vi.fn<typeof fetch>();

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  privateKey = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64")}\n-----END PRIVATE KEY-----`;
  publicKey = pair.publicKey;
  const production = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  productionPrivateKey = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(await crypto.subtle.exportKey("pkcs8", production.privateKey)).toString("base64")}\n-----END PRIVATE KEY-----`;
  productionPublicKey = production.publicKey;
});
beforeEach(() => {
  vi.stubEnv("APNS_TEAM_ID", "TEAM123456");
  vi.stubEnv("APNS_SANDBOX_KEY_ID", "KEY1234567");
  vi.stubEnv("APNS_PRODUCTION_KEY_ID", "PROD123456");
  vi.stubEnv("APNS_BUNDLE_ID", "com.onpar.app");
  vi.stubEnv("APNS_SANDBOX_PRIVATE_KEY", privateKey);
  vi.stubEnv("APNS_PRODUCTION_PRIVATE_KEY", productionPrivateKey);
  fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });

function call(index = 0) {
  const [url, options] = fetchMock.mock.calls[index];
  return { url, options: options!, headers: new Headers(options?.headers), payload: JSON.parse(options!.body as string) };
}
function jwt(index = 0) { return call(index).headers.get("authorization")!.slice(7); }

describe("native cleaning APNs delivery", () => {
  it("uses fixed environment hosts, correct headers, and only room details", async () => {
    expect(isApnsConfigured()).toBe(true);
    expect(await sendCleaningPush(token, "sandbox", alert)).toEqual({ ok: true });
    const first = call();
    expect(first.url).toBe(`https://api.sandbox.push.apple.com/3/device/${token}`);
    expect(first.headers.get("apns-topic")).toBe("com.onpar.app");
    expect(first.headers.get("apns-push-type")).toBe("alert");
    expect(first.headers.get("apns-priority")).toBe("10");
    expect(Number(first.headers.get("apns-expiration"))).toBeGreaterThan(Math.floor(Date.now() / 1000));
    expect(first.headers.get("apns-collapse-id")).toMatch(/^[a-f0-9]{64}$/);
    expect(first.options.redirect).toBe("manual");
    expect(first.options.signal).toBeInstanceOf(AbortSignal);
    expect(first.payload).toEqual({
      aps: { alert: { title: "Room ready to clean", body: "Purple Room needs cleaning." }, sound: "default", "thread-id": "room-cleaning" },
      path: "/staff", roomCode: "P", alertId: "cleaning-alert-1",
    });
    await sendCleaningPush(token, "production", { ...alert, guestReadyAt: "2026-10-30T20:01:00Z" });
    expect(call(1).url).toBe(`https://api.push.apple.com/3/device/${token}`);
    expect(call(1).payload.aps.alert.body).toContain("A guest is waiting.");
    expect(call(1).headers.get("apns-collapse-id")).not.toBe(first.headers.get("apns-collapse-id"));
  });

  it("signs independent verifiable environment JWTs and caches both without mixed-device churn", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-30T20:00:00Z"));
    await sendCleaningPush(token, "sandbox", alert);
    const signed = jwt();
    const [header, claims, signature] = signed.split(".");
    expect(JSON.parse(Buffer.from(header, "base64url").toString())).toEqual({ alg: "ES256", kid: "KEY1234567" });
    expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toEqual({ iss: "TEAM123456", iat: Math.floor(Date.now() / 1000) });
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, publicKey,
      Buffer.from(signature, "base64url"), new TextEncoder().encode(`${header}.${claims}`))).toBe(true);
    await sendCleaningPush(token, "production", alert);
    const productionSigned = jwt(1);
    const [productionHeader, productionClaims, productionSignature] = productionSigned.split(".");
    expect(JSON.parse(Buffer.from(productionHeader, "base64url").toString()).kid).toBe("PROD123456");
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, productionPublicKey,
      Buffer.from(productionSignature, "base64url"), new TextEncoder().encode(`${productionHeader}.${productionClaims}`))).toBe(true);
    expect(productionSigned).not.toBe(signed);
    vi.advanceTimersByTime(19 * 60_000);
    await sendCleaningPush(token, "sandbox", alert);
    expect(jwt(2)).toBe(signed);
    await sendCleaningPush(token, "production", alert);
    expect(jwt(3)).toBe(productionSigned);
    vi.stubEnv("APNS_SANDBOX_KEY_ID", "OTHER12345");
    await sendCleaningPush(token, "sandbox", alert);
    const rotated = jwt(4);
    expect(JSON.parse(Buffer.from(rotated.split(".")[0], "base64url").toString()).kid).toBe("OTHER12345");
    await sendCleaningPush(token, "production", alert);
    expect(jwt(5)).toBe(productionSigned);
    vi.advanceTimersByTime(60_000);
    await sendCleaningPush(token, "production", alert);
    expect(jwt(6)).not.toBe(productionSigned);
    await sendCleaningPush(token, "sandbox", alert);
    expect(jwt(7)).toBe(rotated);
  });

  it("preserves devices on authentication/server failures and removes only invalid registrations", async () => {
    for (const [status, reason, permanent] of [
      [400, "BadDeviceToken", true], [400, "DeviceTokenNotForTopic", true], [410, "Unregistered", true],
      [403, "InvalidProviderToken", false], [400, "BadTopic", false], [429, "TooManyRequests", false], [500, "InternalServerError", false],
    ] as const) {
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ reason }), { status }));
      expect(await sendCleaningPush(token, "sandbox", alert)).toEqual({ ok: false, permanent });
    }
  });

  it("does not follow redirects or classify them as permanently invalid devices", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, {
      status: 307, headers: { Location: "https://elsewhere.invalid/collect" },
    }));
    expect(await sendCleaningPush(token, "sandbox", alert)).toEqual({ ok: false, permanent: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(call().options.redirect).toBe("manual");
    expect(call().url).toBe(`https://api.sandbox.push.apple.com/3/device/${token}`);
  });

  it("fails before transport for missing or invalid configuration and untrusted destinations", async () => {
    vi.stubEnv("APNS_SANDBOX_PRIVATE_KEY", "invalid");
    vi.stubEnv("APNS_PRODUCTION_PRIVATE_KEY", "");
    expect(isApnsConfigured()).toBe(false);
    await expect(sendCleaningPush(token, "sandbox", alert)).rejects.toThrow("not configured");
    vi.stubEnv("APNS_SANDBOX_PRIVATE_KEY", privateKey.replace(/\n/g, "\\n"));
    expect(isApnsConfigured()).toBe(true);
    expect(isApnsConfigured("sandbox")).toBe(true);
    expect(isApnsConfigured("production")).toBe(false);
    await expect(sendCleaningPush(token, "production", alert)).rejects.toThrow("not configured");
    await expect(sendCleaningPush("bad/token", "sandbox", alert)).rejects.toThrow("Invalid push device");
    await expect(sendCleaningPush(token, "https://elsewhere.invalid" as "sandbox", alert)).rejects.toThrow("Invalid push device");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never falls back to legacy shared signing credentials", () => {
    vi.stubEnv("APNS_SANDBOX_PRIVATE_KEY", "");
    vi.stubEnv("APNS_PRODUCTION_PRIVATE_KEY", "");
    vi.stubEnv("APNS_KEY_ID", "KEY1234567");
    vi.stubEnv("APNS_PRIVATE_KEY", privateKey);
    expect(isApnsConfigured()).toBe(false);
  });
});
