import { NextRequest, NextResponse } from "next/server";
import {
  dismissKaraokeHelpAlert,
  listKaraokeHelpAlerts,
  requestKaraokeHelp,
} from "@/lib/help-alerts";
import { isValidStaffToken, STAFF_AUTH_COOKIE } from "@/lib/staff-auth";
import { consumeRateLimit } from "@/lib/rate-limit";

async function staffAuthorized(request: NextRequest): Promise<boolean> {
  return isValidStaffToken(request.cookies.get(STAFF_AUTH_COOKIE)?.value);
}

export async function POST(request: NextRequest) {
  const rate = consumeRateLimit(request, "kiosk-help", 3, 2 * 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Help is already on the way." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }
  try {
    return NextResponse.json({
      alert: await requestKaraokeHelp("Karaoke check-in kiosk"),
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not request help" },
      { status: 500 },
    );
  }
}

export async function GET(request: NextRequest) {
  if (!(await staffAuthorized(request))) {
    return NextResponse.json({ error: "Staff sign-in required" }, { status: 401 });
  }
  try {
    return NextResponse.json({ alerts: await listKaraokeHelpAlerts() });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not load alerts" },
      { status: 500 },
    );
  }
}

export async function DELETE(request: NextRequest) {
  if (!(await staffAuthorized(request))) {
    return NextResponse.json({ error: "Staff sign-in required" }, { status: 401 });
  }
  const id = request.nextUrl.searchParams.get("id")?.trim();
  if (!id) return NextResponse.json({ error: "Alert id required" }, { status: 400 });
  try {
    await dismissKaraokeHelpAlert(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not dismiss alert" },
      { status: 500 },
    );
  }
}
