export const STAFF_AUTH_COOKIE = "onpar_staff_session";

function staffCode(): string {
  const configured = process.env.STAFF_ACCESS_CODE?.trim();
  if (configured) return configured;
  return process.env.NODE_ENV === "production" ? "" : "4464";
}

function authSecret(): string {
  const configured = process.env.STAFF_AUTH_SECRET?.trim();
  if (configured) return configured;
  if (process.env.NODE_ENV === "production") {
    throw new Error("STAFF_AUTH_SECRET is required in production");
  }
  return (
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || "onpar-local-staff-auth"
  );
}

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export async function staffSessionToken(): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(authSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return toHex(
    await crypto.subtle.sign("HMAC", key, encoder.encode("onpar-staff")),
  );
}

export function isValidStaffCode(value: string): boolean {
  return value.trim() === staffCode();
}

export function isValidManagerOverrideCode(value?: string | null): boolean {
  const configured = process.env.MANAGER_OVERRIDE_CODE?.trim();
  const expected =
    configured || (process.env.NODE_ENV === "production" ? "" : "9999");
  return (
    Boolean(value?.trim()) &&
    Boolean(expected) &&
    value?.trim() === expected
  );
}

export async function isValidStaffToken(value?: string | null): Promise<boolean> {
  if (!value) return false;
  return value === (await staffSessionToken());
}
