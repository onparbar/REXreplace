import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";

export type KaraokeHelpAlert = {
  id: string;
  requestedAt: string;
  source: string;
};

const EVENT_TYPE = "karaoke_help_requested";
const HELP_DEDUPLICATION_MS = 2 * 60_000;
const demoAlerts: KaraokeHelpAlert[] = [];

export async function requestKaraokeHelp(source: string): Promise<KaraokeHelpAlert> {
  const requestedAt = new Date().toISOString();
  if (!isSupabaseConfigured()) {
    const existing = demoAlerts.find(
      (alert) =>
        Date.now() - new Date(alert.requestedAt).getTime() < HELP_DEDUPLICATION_MS,
    );
    if (existing) return existing;
    const alert = { id: crypto.randomUUID(), requestedAt, source };
    demoAlerts.push(alert);
    return alert;
  }

  const supabase = createAdminClient();
  const { data: recent, error: recentError } = await supabase
    .from("gotab_webhook_events")
    .select("id, payload, created_at")
    .eq("event_type", EVENT_TYPE)
    .is("processed_at", null)
    .gte(
      "created_at",
      new Date(Date.now() - HELP_DEDUPLICATION_MS).toISOString(),
    )
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (recentError) throw new Error(recentError.message);
  if (recent) {
    const payload = (recent.payload ?? {}) as Record<string, unknown>;
    return {
      id: recent.id,
      requestedAt:
        typeof payload.requestedAt === "string"
          ? payload.requestedAt
          : recent.created_at,
      source: typeof payload.source === "string" ? payload.source : source,
    };
  }

  const { data, error } = await supabase
    .from("gotab_webhook_events")
    .insert({
      event_type: EVENT_TYPE,
      payload: { requestedAt, source },
      signature_valid: true,
    })
    .select("id, payload, created_at")
    .single();
  if (error) throw new Error(error.message);
  const payload = (data.payload ?? {}) as Record<string, unknown>;
  return {
    id: data.id,
    requestedAt:
      typeof payload.requestedAt === "string" ? payload.requestedAt : data.created_at,
    source: typeof payload.source === "string" ? payload.source : source,
  };
}

export async function listKaraokeHelpAlerts(): Promise<KaraokeHelpAlert[]> {
  if (!isSupabaseConfigured()) return [...demoAlerts];
  const { data, error } = await createAdminClient()
    .from("gotab_webhook_events")
    .select("id, payload, created_at")
    .eq("event_type", EVENT_TYPE)
    .is("processed_at", null)
    .order("created_at", { ascending: true })
    .limit(20);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => {
    const payload = (row.payload ?? {}) as Record<string, unknown>;
    return {
      id: row.id,
      requestedAt:
        typeof payload.requestedAt === "string" ? payload.requestedAt : row.created_at,
      source:
        typeof payload.source === "string" ? payload.source : "Karaoke check-in kiosk",
    };
  });
}

export async function dismissKaraokeHelpAlert(id: string): Promise<void> {
  if (!isSupabaseConfigured()) {
    const index = demoAlerts.findIndex((alert) => alert.id === id);
    if (index >= 0) demoAlerts.splice(index, 1);
    return;
  }
  const { error } = await createAdminClient()
    .from("gotab_webhook_events")
    .update({ processed_at: new Date().toISOString() })
    .eq("id", id)
    .eq("event_type", EVENT_TYPE);
  if (error) throw new Error(error.message);
}
