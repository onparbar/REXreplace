import { NextRequest, NextResponse } from "next/server";
import {
  hasSameOrigin,
  requirePricingAdminApi,
} from "@/lib/admin-request";
import { readJsonBody } from "@/lib/http-input";
import {
  getVenuePricingSnapshot,
  PricingRevisionConflictError,
  saveVenuePricingConfig,
} from "@/lib/pricing-config-store";

export async function GET(request: NextRequest) {
  const unauthorized = await requirePricingAdminApi(request);
  if (unauthorized) return unauthorized;
  try {
    return NextResponse.json(await getVenuePricingSnapshot(), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Pricing could not be loaded" },
      { status: 503 },
    );
  }
}

export async function PUT(request: NextRequest) {
  const unauthorized = await requirePricingAdminApi(request);
  if (unauthorized) return unauthorized;
  if (!hasSameOrigin(request)) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }

  const body = await readJsonBody<{
    config?: unknown;
    expectedRevision?: string | null;
  }>(request);
  if (!body?.config || body.expectedRevision === undefined) {
    return NextResponse.json({ error: "Invalid pricing update" }, { status: 400 });
  }

  try {
    const snapshot = await saveVenuePricingConfig(
      body.config,
      body.expectedRevision,
    );
    return NextResponse.json(snapshot, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Pricing could not be saved" },
      { status: error instanceof PricingRevisionConflictError ? 409 : 400 },
    );
  }
}
