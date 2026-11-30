import { findStaffEmployee, type StaffEmployeeIdentity } from "./staff-employees";

export const STAFF_AUTH_COOKIE = "onpar_staff_session";
export const STAFF_SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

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

async function signingKey() {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(authSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return key;
}

export async function staffSessionToken(employee: StaffEmployeeIdentity): Promise<string> {
  const issuedAt = Date.now();
  const payload = Buffer.from(JSON.stringify({
    version: 1,
    sessionId: crypto.randomUUID(),
    name: employee.name,
    issuedAt,
    expiresAt: issuedAt + STAFF_SESSION_MAX_AGE_SECONDS * 1000,
  }), "utf8").toString("base64url");
  const signature = toHex(await crypto.subtle.sign(
    "HMAC", await signingKey(), new TextEncoder().encode(`onpar-staff-v1:${payload}`),
  ));
  return `${payload}.${signature}`;
}

/** Server-only proof lets push bindings expire when staff signing credentials rotate. */
export async function staffPushSessionProof(sessionHash: string, employeeName: string, expiresAt: string): Promise<string> {
  return toHex(await crypto.subtle.sign("HMAC", await signingKey(), new TextEncoder().encode(
    JSON.stringify(["onpar-staff-push-v1", sessionHash, employeeName, expiresAt]),
  )));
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
  return Boolean(await readStaffSession(value));
}

export async function readStaffSession(value?: string | null): Promise<StaffEmployeeIdentity | null> {
  if (!value || value.length > 1024) return null;
  const [payload, signature, extra] = value.split(".");
  if (!payload || !/^[a-f0-9]{64}$/.test(signature ?? "") || extra !== undefined) return null;
  try {
    const expected = toHex(await crypto.subtle.sign(
      "HMAC", await signingKey(), new TextEncoder().encode(`onpar-staff-v1:${payload}`),
    ));
    let difference = 0;
    for (let i = 0; i < expected.length; i++) difference |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
    if (difference !== 0) return null;
    const session = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    const now = Date.now();
    if (session?.version !== 1 || typeof session.name !== "string" ||
      !Number.isSafeInteger(session.issuedAt) || !Number.isSafeInteger(session.expiresAt) ||
      session.issuedAt > now || session.expiresAt <= now || session.expiresAt <= session.issuedAt ||
      session.expiresAt - session.issuedAt > STAFF_SESSION_MAX_AGE_SECONDS * 1000) return null;
    return findStaffEmployee(session.name);
  } catch {
    return null;
  }
}
