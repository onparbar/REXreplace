import { NextResponse } from "next/server";
import { getVenuePricingSnapshot } from "@/lib/pricing-config-store";

export async function GET() {
  try {
    const snapshot = await getVenuePricingSnapshot();
    return NextResponse.json(snapshot, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Pricing could not be loaded",
      },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
