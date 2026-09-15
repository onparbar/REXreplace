export const PRICING_ADMIN_AUTH_COOKIE = "onpar_pricing_admin_session";

function configuredPassword(): string {
  const password = process.env.PRICING_ADMIN_PASSWORD?.trim();
  if (!password) {
    throw new Error("PRICING_ADMIN_PASSWORD is not configured");
  }
  return password;
}

function authSecret(): string {
  const secret = process.env.PRICING_ADMIN_AUTH_SECRET?.trim();
  if (!secret) {
    throw new Error("PRICING_ADMIN_AUTH_SECRET is not configured");
  }
  return secret;
}

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function sha256(value: string): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(value);
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left[index] ^ right[index];
  }
  return difference === 0;
}

export async function isValidPricingAdminPassword(
  value: string,
): Promise<boolean> {
  const [provided, expected] = await Promise.all([
    sha256(value),
    sha256(configuredPassword()),
  ]);
  return constantTimeEqual(provided, expected);
}

export async function pricingAdminSessionToken(): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(authSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return toHex(
    await crypto.subtle.sign(
      "HMAC",
      key,
      encoder.encode("onpar-pricing-admin-v1"),
    ),
  );
}

export async function isValidPricingAdminToken(
  value?: string | null,
): Promise<boolean> {
  if (!value) return false;
  const [provided, expected] = await Promise.all([
    sha256(value),
    sha256(await pricingAdminSessionToken()),
  ]);
  return constantTimeEqual(provided, expected);
}
