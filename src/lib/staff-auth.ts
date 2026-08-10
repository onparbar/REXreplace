export const STAFF_AUTH_COOKIE = "onpar_staff_session";

function staffCode(): string {
  return process.env.STAFF_ACCESS_CODE?.trim() || "4464";
}

function authSecret(): string {
  return (
    process.env.STAFF_AUTH_SECRET?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    "onpar-local-staff-auth"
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
  return (
    Boolean(value?.trim()) &&
    value?.trim() === (process.env.MANAGER_OVERRIDE_CODE?.trim() || "9999")
  );
}

export async function isValidStaffToken(value?: string | null): Promise<boolean> {
  if (!value) return false;
  return value === (await staffSessionToken());
}
