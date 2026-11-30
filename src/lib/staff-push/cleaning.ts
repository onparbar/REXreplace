import "server-only";
import { listRoomCleaningAlerts, latestCleaningAlertsByRoom } from "@/lib/room-cleaning";
import { findStaffEmployee } from "@/lib/staff-employees";
import { staffPushSessionProof } from "@/lib/staff-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { isApnsConfigured, sendCleaningPush, type CleaningPush, type PushEnvironment } from "./apns";
import { pushHash, pushStorageConfigured } from "./devices";

type Device = {
  id: string; token: string; environment: PushEnvironment; employee_name: string;
  session_hash: string; session_proof: string; expires_at: string; updated_at: string;
};
export type CleaningPushResult = { sent: number; failed: number; skipped: number; disabled: number; configured: boolean };

export async function sendPendingCleaningPushes(now = new Date()): Promise<CleaningPushResult> {
  const result: CleaningPushResult = { sent: 0, failed: 0, skipped: 0, disabled: 0, configured: false };
  if (!isApnsConfigured() || !pushStorageConfigured()) return result;
  result.configured = true;
  const db = createAdminClient();
  const { error: cleanupError } = await db.from("staff_push_devices").delete().lte("expires_at", now.toISOString());
  if (cleanupError) throw new Error("Could not load room alert registrations");
  const { error: revokeCleanupError } = await db.from("staff_push_revoked_sessions").delete().lte("expires_at", now.toISOString());
  if (revokeCleanupError) throw new Error("Could not load room alert registrations");

  const devices: Device[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db.from("staff_push_devices")
      .select("id,token,environment,employee_name,session_hash,session_proof,expires_at,updated_at")
      .gt("expires_at", now.toISOString()).order("id").range(offset, offset + 999);
    if (error) throw new Error("Could not load room alert registrations");
    devices.push(...(data ?? []) as Device[]);
    if ((data?.length ?? 0) < 1000) break;
  }
  // A broken roster throws before sending anything; removed employees are revoked.
  const active: Device[] = [];
  for (const device of devices) {
    if (findStaffEmployee(device.employee_name) && device.session_proof === await staffPushSessionProof(device.session_hash, device.employee_name, new Date(device.expires_at).toISOString())) active.push(device);
  }
  for (const device of devices.filter(device => !active.includes(device))) {
    const { error } = await db.from("staff_push_devices").delete().eq("id", device.id).eq("session_hash", device.session_hash);
    if (error) throw new Error("Could not revoke room alert registration");
    result.disabled++;
  }

  // This creates due cleaning events even while every staff phone is suspended.
  const alerts = [...latestCleaningAlertsByRoom(await listRoomCleaningAlerts(now)).values()];
  const versions = await Promise.all(alerts.map(async alert => ({
    alert,
    eventKey: await pushHash(JSON.stringify([alert.id, alert.endedAt, alert.guestReadyAt])),
  })));
  const jobs = active.flatMap(device => versions.map(version => ({ device, ...version })));
  async function deliver(device: Device, alert: CleaningPush, eventKey: string) {
    if (!isApnsConfigured(device.environment)) { result.skipped++; return; }
    const { data: claim, error } = await db.rpc("claim_staff_push_delivery", {
      p_device_id: device.id, p_event_key: eventKey, p_session_hash: device.session_hash,
      p_alert_id: alert.id, p_ended_at: alert.endedAt, p_guest_ready_at: alert.guestReadyAt,
    });
    if (error) { result.failed++; return; }
    if (!claim) { result.skipped++; return; }
    let sent = false;
    try {
      const response = await sendCleaningPush(device.token, device.environment, alert);
      sent = response.ok;
      if (!response.ok && response.permanent) {
        const { error: removeError } = await db.from("staff_push_devices").delete()
          .eq("id", device.id).eq("session_hash", device.session_hash).eq("updated_at", device.updated_at);
        if (removeError) throw new Error("Could not disable invalid device");
        result.disabled++;
      }
    } catch {
      // Never log device tokens, credentials or raw APNs errors.
      sent = false;
    }
    const { error: finishError } = await db.rpc("finish_staff_push_delivery", {
      p_device_id: device.id, p_event_key: eventKey, p_session_hash: device.session_hash,
      p_claim_id: claim, p_sent: sent,
    });
    if (sent && !finishError) result.sent++;
    else result.failed++;
  }
  // Bound outbound concurrency; each lease is claimed immediately before sending.
  for (let index = 0; index < jobs.length; index += 5) {
    await Promise.all(jobs.slice(index, index + 5).map(job => deliver(job.device, job.alert, job.eventKey)));
  }
  return result;
}
