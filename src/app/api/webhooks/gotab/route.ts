import { NextRequest, NextResponse } from "next/server";
import { getGoTabConfig, isGoTabConfigured } from "@/lib/gotab/config";
import { processGoTabWebhook } from "@/lib/gotab/process-webhook";
import {
  verifyGoTabWebhookSignature,
  type GoTabWebhookPayload,
} from "@/lib/gotab/webhook";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  if (!isGoTabConfigured() || !getGoTabConfig().webhookSecret) {
    return NextResponse.json(
      { error: "GoTab webhook signing secret is not configured" },
      { status: 503 },
    );
  }
  const rawBody = await req.text();
  const signature = req.headers.get("x-gotab-signature");

  let signatureValid = true;
  try {
    signatureValid = verifyGoTabWebhookSignature(rawBody, signature);
  } catch {
    signatureValid = false;
  }
  if (!signatureValid) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  let payload: GoTabWebhookPayload;
  try {
    payload = JSON.parse(rawBody) as GoTabWebhookPayload;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (
    !payload.type ||
    !payload.createdAt ||
    payload.locationUuid !== getGoTabConfig().locationUuid
  ) {
    return NextResponse.json(
      { error: "Webhook payload is missing required fields or has the wrong location" },
      { status: 400 },
    );
  }

  let webhookId: string | null = null;
  if (isSupabaseConfigured()) {
    const supabase = createAdminClient();
    const { data } = await supabase
      .from("gotab_webhook_events")
      .insert({
        event_type: payload.type,
        target_uuid: payload.targetUuid ?? null,
        target_id: payload.targetId ?? null,
        location_uuid: payload.locationUuid ?? null,
        payload,
        signature_valid: signatureValid,
      })
      .select("id")
      .single();
    webhookId = data?.id ?? null;
  }

  let processResult: { action: string; detail?: string } = {
    action: "skipped",
    detail: "gotab_not_configured",
  };
  try {
    processResult = await processGoTabWebhook(payload, req.nextUrl.origin);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "process failed";
    if (webhookId && isSupabaseConfigured()) {
      await createAdminClient()
        .from("gotab_webhook_events")
        .update({ processing_error: msg })
        .eq("id", webhookId);
    }
    return NextResponse.json({ error: msg }, { status: 500 });
  }

  if (webhookId && isSupabaseConfigured()) {
    await createAdminClient()
      .from("gotab_webhook_events")
      .update({
        processed_at: new Date().toISOString(),
        processing_error: null,
      })
      .eq("id", webhookId);
  }

  return NextResponse.json({ ok: true, ...processResult });
}
