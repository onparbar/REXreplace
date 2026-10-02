import { NextRequest, NextResponse } from "next/server";
import { requireStaffApi } from "@/lib/staff-request";
import { isSingaConfigured } from "@/lib/singa/config";
import { listSingaTimerDevices } from "@/lib/singa/client";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function providerReason(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  const status = message.match(/\((\d{3})(?:\s|:)/)?.[1];
  return status ? `provider_http_${status}` : "provider_request_failed";
}

export async function GET(request: NextRequest) {
  const unauthorized = await requireStaffApi(request);
  if (unauthorized) return unauthorized;

  if (!isSingaConfigured()) {
    return NextResponse.json(
      {
        service: "singa",
        status: "unhealthy",
        configured: false,
      },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  try {
    const devices = await listSingaTimerDevices();
    return NextResponse.json(
      {
        service: "singa",
        status: "healthy",
        configured: true,
        deviceCount: devices.length,
      },
      { headers: NO_STORE_HEADERS },
    );
  } catch (error) {
    return NextResponse.json(
      {
        service: "singa",
        status: "unhealthy",
        configured: true,
        reason: providerReason(error),
      },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }
}
