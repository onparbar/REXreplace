import "server-only";
import { readStaffSession, staffPushSessionProof } from "@/lib/staff-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSupabaseServiceRoleKey, isSupabaseConfigured } from "@/lib/supabase/env";
import { isApnsConfigured, type PushEnvironment } from "./apns";

export type PushDeviceInput = { token: string; environment: PushEnvironment };
export type PushSession = { employeeName: string; sessionHash: string; expiresAt: string; proof: string };
export const PUSH_UNAVAILABLE = "Room alerts are not configured yet. Please contact a manager.";
export class PushSessionRevoked extends Error {}

export async function pushHash(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function parsePushDevice(value: Record<string, unknown> | null): PushDeviceInput | null {
  if (typeof value?.token !== "string" || typeof value.environment !== "string" || !["sandbox", "production"].includes(value.environment)) return null;
  const token = value.token.trim().toLowerCase();
  return /^[a-f0-9]{64,512}$/.test(token) && token.length % 2 === 0
    ? { token, environment: value.environment as PushEnvironment } : null;
}

export async function readPushSession(cookie?: string): Promise<PushSession | null> {
  const employee = await readStaffSession(cookie);
  if (!employee || !cookie) return null;
  // Decode only after readStaffSession authenticates the signature, roster and expiry.
  const payload = JSON.parse(Buffer.from(cookie.split(".")[0], "base64url").toString("utf8"));
  const sessionHash = await pushHash(cookie);
  const expiresAt = new Date(payload.expiresAt).toISOString();
  return { employeeName: employee.name, sessionHash, expiresAt, proof: await staffPushSessionProof(sessionHash, employee.name, expiresAt) };
}

export function pushStorageConfigured(): boolean {
  return isSupabaseConfigured() && Boolean(getSupabaseServiceRoleKey());
}

export async function registerPushDevice(input: PushDeviceInput, session: PushSession): Promise<void> {
  if (!isApnsConfigured(input.environment) || !pushStorageConfigured()) throw new Error(PUSH_UNAVAILABLE);
  const { data, error } = await createAdminClient().rpc("register_staff_push_device", {
    p_token: input.token, p_environment: input.environment, p_employee_name: session.employeeName,
    p_session_hash: session.sessionHash, p_expires_at: session.expiresAt, p_session_proof: session.proof,
  });
  if (error) throw new Error(PUSH_UNAVAILABLE);
  if (!data) throw new PushSessionRevoked("Staff sign-in required");
}

export async function removePushDevice(input: PushDeviceInput, session: PushSession): Promise<void> {
  if (!pushStorageConfigured()) throw new Error(PUSH_UNAVAILABLE);
  const { error } = await createAdminClient().from("staff_push_devices").delete()
    .eq("token", input.token).eq("environment", input.environment).eq("session_hash", session.sessionHash);
  if (error) throw new Error(PUSH_UNAVAILABLE);
}

export async function revokePushSession(cookie?: string): Promise<void> {
  if (!cookie || cookie.length > 1024 || !pushStorageConfigured()) return;
  const session = await readPushSession(cookie);
  // Public logout may clear an invalid cookie, but must not persist arbitrary hashes.
  if (!session) return;
  const { error } = await createAdminClient().rpc("revoke_staff_push_session", {
    p_session_hash: session.sessionHash, p_expires_at: session.expiresAt,
  });
  // Before migration 012 there cannot be registered devices to revoke.
  if (error && error.code !== "42P01" && error.code !== "PGRST202") throw new Error(PUSH_UNAVAILABLE);
}
