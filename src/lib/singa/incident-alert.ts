import "server-only";
import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { sendSms } from "@/lib/sms/twilio";

export type SingaIncident = { area: "login" | "room timers"; issue: string };

export function singaFailureNeedsAlert(status: number, path: string): boolean {
  if ([401, 403, 405, 410, 429].includes(status) || status >= 500) return true;
  // A missing individual session is normal after expiry/deletion, not proof of a changed API route.
  return status === 404 && !/\/sessions\/[^/?]+\/?(?:\?|$)/.test(path);
}

export async function sendSingaIncidentAlert(incident: SingaIncident): Promise<void> {
  if (!isSupabaseConfigured()) return;
  try {
    const db = createAdminClient();
    const { data: claimId, error } = await db.rpc("claim_singa_incident_alert", { p_issue: `${incident.area}: ${incident.issue}` });
    if (error || !claimId) {
      if (error) console.error("[singa-alert] Could not claim incident notification");
      return;
    }
    const sent = await sendSms("+13309906737", `On Par: Singa API issue (${incident.issue}; ${incident.area}). Possible access or API route change. Check-in and staff room controls may be affected. Check Singa, then https://onparbookings.com/staff`);
    const { error: updateError } = await db.from("provider_incident_alerts").update({
      sms_sent: sent,
      ...(!sent ? { next_alert_at: new Date(Date.now() + 5 * 60_000).toISOString() } : {}),
    }).eq("service", "singa").eq("claim_id", claimId);
    if (updateError) console.error("[singa-alert] Could not record notification result");
  } catch {
    console.error("[singa-alert] Incident notification failed");
  }
}

export function queueSingaIncident(incident: SingaIncident): void {
  try {
    after(() => sendSingaIncidentAlert(incident));
  } catch {
    // A non-request caller has no background lifecycle; do not alter the provider error.
    console.error("[singa-alert] Could not schedule incident notification");
  }
}
