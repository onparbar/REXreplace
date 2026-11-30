import "server-only";

export type PushEnvironment = "sandbox" | "production";
export type CleaningPush = {
  id: string;
  resourceName: string;
  resourceCode: string;
  endedAt: string;
  deadlineAt: string;
  guestReadyAt: string | null;
};

type ApnsConfiguration = {
  environment: PushEnvironment;
  teamId: string;
  keyId: string;
  bundleId: string;
  privateKey: string;
};

const encoder = new TextEncoder();
const cachedJwts = new Map<PushEnvironment, { configuration: string; issuedAt: number; token: Promise<string> }>();

function configuration(environment: PushEnvironment): ApnsConfiguration | null {
  const teamId = process.env.APNS_TEAM_ID?.trim() ?? "";
  const keyId = (environment === "sandbox" ? process.env.APNS_SANDBOX_KEY_ID : process.env.APNS_PRODUCTION_KEY_ID)?.trim() ?? "";
  const bundleId = process.env.APNS_BUNDLE_ID?.trim() ?? "";
  const privateKey = ((environment === "sandbox" ? process.env.APNS_SANDBOX_PRIVATE_KEY : process.env.APNS_PRODUCTION_PRIVATE_KEY) ?? "").replace(/\\n/g, "\n").trim();
  if (!/^[A-Z0-9]{10}$/.test(teamId) || !/^[A-Z0-9]{10}$/.test(keyId) ||
      bundleId.length > 255 || !/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(bundleId) ||
      !/^-----BEGIN PRIVATE KEY-----\s+[A-Za-z0-9+/=\s]+\s+-----END PRIVATE KEY-----$/.test(privateKey)) return null;
  try {
    const size = privateKeyBytes(privateKey).byteLength;
    if (size < 80 || size > 2048) return null;
  } catch { return null; }
  return { environment, teamId, keyId, bundleId, privateKey };
}

export function isApnsConfigured(environment?: PushEnvironment): boolean {
  if (environment !== undefined) return ["sandbox", "production"].includes(environment) && configuration(environment) !== null;
  return configuration("sandbox") !== null || configuration("production") !== null;
}

function privateKeyBytes(pem: string): Uint8Array<ArrayBuffer> {
  const encoded = pem.replace(/-----[^-]+-----/g, "").replace(/\s/g, "");
  return Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
}

function base64url(bytes: Uint8Array): string {
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""))
    .replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

async function providerToken(config: ApnsConfiguration): Promise<string> {
  const issuedAt = Math.floor(Date.now() / 1000);
  const identity = JSON.stringify(config);
  const cachedJwt = cachedJwts.get(config.environment);
  // APNs requests must reuse a provider token for at least 20 minutes; it expires after an hour.
  if (cachedJwt?.configuration === identity && issuedAt >= cachedJwt.issuedAt &&
      issuedAt - cachedJwt.issuedAt < 20 * 60) return cachedJwt.token;

  const token = (async () => {
    try {
      const header = base64url(encoder.encode(JSON.stringify({ alg: "ES256", kid: config.keyId })));
      const claims = base64url(encoder.encode(JSON.stringify({ iss: config.teamId, iat: issuedAt })));
      const signingInput = `${header}.${claims}`;
      const key = await crypto.subtle.importKey("pkcs8", privateKeyBytes(config.privateKey),
        { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
      const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, encoder.encode(signingInput));
      return `${signingInput}.${base64url(new Uint8Array(signature))}`;
    } catch {
      throw new Error("Apple push signing is unavailable");
    }
  })();
  const next = { configuration: identity, issuedAt, token };
  cachedJwts.set(config.environment, next);
  try { return await token; }
  catch (error) {
    if (cachedJwts.get(config.environment) === next) cachedJwts.delete(config.environment);
    throw error;
  }
}

export async function sendCleaningPush(
  token: string,
  environment: PushEnvironment,
  alert: CleaningPush,
): Promise<{ ok: true } | { ok: false; permanent: boolean }> {
  if (!/^[a-f0-9]{64,512}$/i.test(token) || token.length % 2 !== 0 ||
      (environment !== "sandbox" && environment !== "production")) throw new Error("Invalid push device");
  const config = configuration(environment);
  if (!config) throw new Error("Apple push notifications are not configured");
  const roomName = alert.resourceName.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 100) || "A room";
  const payload = {
    aps: {
      alert: {
        title: "Room ready to clean",
        body: `${roomName} needs cleaning.${alert.guestReadyAt ? " A guest is waiting." : ""}`,
      },
      sound: "default",
      "thread-id": "room-cleaning",
    },
    path: "/staff",
    roomCode: alert.resourceCode,
    alertId: alert.id,
  };
  const version = `${alert.id}:${alert.endedAt}:${alert.guestReadyAt ?? ""}`;
  const collapseId = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(version))),
    (byte) => byte.toString(16).padStart(2, "0")).join("");
  const host = environment === "production" ? "api.push.apple.com" : "api.sandbox.push.apple.com";
  // APNs requires HTTP/2 egress; verify real delivery from the deployed Worker.
  // Keep queued cleaning notices short-lived rather than delivering stale alerts hours later.
  const response = await fetch(`https://${host}/3/device/${token.toLowerCase()}`, {
    method: "POST",
    headers: {
      authorization: `bearer ${await providerToken(config)}`,
      "content-type": "application/json",
      "apns-topic": config.bundleId,
      "apns-push-type": "alert",
      "apns-priority": "10",
      "apns-expiration": String(Math.floor(Date.now() / 1000) + 5 * 60),
      "apns-collapse-id": collapseId,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000),
    redirect: "manual",
    cache: "no-store",
  });
  if (response.status === 200) return { ok: true };
  let reason = "";
  try { reason = (await response.json() as { reason?: string }).reason ?? ""; } catch { /* Preserve retries. */ }
  return {
    ok: false,
    permanent: response.status === 410 || (response.status === 400 &&
      ["BadDeviceToken", "DeviceTokenNotForTopic", "Unregistered"].includes(reason)),
  };
}
