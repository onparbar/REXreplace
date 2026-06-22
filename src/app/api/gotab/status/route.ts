import { NextResponse } from "next/server";
import { getGoTabConfig, isGoTabConfigured } from "@/lib/gotab/config";
import { resolveGoTabMap } from "@/lib/gotab/map-resolver";

export async function GET() {
  if (!isGoTabConfigured()) {
    return NextResponse.json({
      configured: false,
      message: "Add GoTab env vars to .env.local (see docs/GOTAB_SETUP.md)",
    });
  }

  try {
    const cfg = getGoTabConfig();
    const resolved = await resolveGoTabMap();
    const mappedRooms = Object.keys(resolved.productMap);
    return NextResponse.json({
      configured: true,
      locationUuid: cfg.locationUuid,
      mapSource: resolved.source,
      mappedRoomCount: mappedRooms.length,
      mappedRooms,
      depositSpotUuid: resolved.depositSpotUuid || null,
      unmatchedResources: resolved.auto?.unmatchedResources ?? [],
      hasWebhookSecret: Boolean(cfg.webhookSecret),
      autoDiscovery: true,
    });
  } catch (e) {
    return NextResponse.json(
      {
        configured: false,
        error: e instanceof Error ? e.message : "Config error",
      },
      { status: 500 },
    );
  }
}
