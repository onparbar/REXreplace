import { NextRequest, NextResponse } from "next/server";
import { getGoTabConfig, isGoTabConfigured } from "@/lib/gotab/config";
import { resolveGoTabMap } from "@/lib/gotab/map-resolver";
import { requireStaffApi } from "@/lib/staff-request";

export async function GET(req: NextRequest) {
  const unauthorized = await requireStaffApi(req);
  if (unauthorized) return unauthorized;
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
