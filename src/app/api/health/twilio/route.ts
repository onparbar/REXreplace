import { NextRequest, NextResponse } from "next/server";
import { requireStaffApi } from "@/lib/staff-request";
import { checkTwilioConnection } from "@/lib/sms/twilio";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function GET(request: NextRequest) {
  const unauthorized = await requireStaffApi(request);
  if (unauthorized) return unauthorized;

  const health = await checkTwilioConnection();
  return NextResponse.json(
    {
      service: "twilio",
      status: health.healthy ? "healthy" : "unhealthy",
      configured: health.configured,
      reason: health.reason,
    },
    {
      status: health.healthy ? 200 : 503,
      headers: NO_STORE_HEADERS,
    },
  );
}
