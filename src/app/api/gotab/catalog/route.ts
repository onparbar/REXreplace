import { NextRequest, NextResponse } from "next/server";
import { isGoTabConfigured } from "@/lib/gotab/config";
import {
  clearGoTabMapCache,
  resolveGoTabMap,
} from "@/lib/gotab/map-resolver";
import { requireStaffApi } from "@/lib/staff-request";

export async function GET(req: NextRequest) {
  const unauthorized = await requireStaffApi(req);
  if (unauthorized) return unauthorized;
  if (!isGoTabConfigured()) {
    return NextResponse.json({
      configured: false,
      message: "Add GoTab API keys to .env.local",
    });
  }

  const refresh = req.nextUrl.searchParams.get("refresh") === "1";

  try {
    const resolved = await resolveGoTabMap(refresh);
    return NextResponse.json({
      configured: true,
      source: resolved.source,
      catalogFetchedAt: resolved.catalogFetchedAt,
      depositSpotUuid: resolved.depositSpotUuid || null,
      depositProductUuid: resolved.auto?.depositProductUuid ?? null,
      depositProductName: resolved.auto?.depositProductName ?? null,
      depositSpotName: resolved.auto?.depositSpotName ?? null,
      rooms: Object.entries(resolved.productMap).map(([code, m]) => ({
        code,
        ...m,
      })),
      unmatchedResources: resolved.auto?.unmatchedResources ?? [],
      unmatchedProducts: resolved.auto?.unmatchedProducts ?? [],
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Catalog fetch failed" },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  const unauthorized = await requireStaffApi(req);
  if (unauthorized) return unauthorized;
  if (!isGoTabConfigured()) {
    return NextResponse.json({ error: "GoTab not configured" }, { status: 503 });
  }
  clearGoTabMapCache();
  const resolved = await resolveGoTabMap(true);
  return NextResponse.json({
    ok: true,
    source: resolved.source,
    mappedRoomCount: Object.keys(resolved.productMap).length,
    unmatchedResources: resolved.auto?.unmatchedResources ?? [],
  });
}
