import { NextRequest, NextResponse } from "next/server";
import { STAFF_AUTH_COOKIE } from "@/lib/staff-auth";
import { readJsonBody } from "@/lib/http-input";
import { consumeRateLimit } from "@/lib/rate-limit";
import { parsePushDevice, readPushSession, registerPushDevice, removePushDevice, PUSH_UNAVAILABLE, PushSessionRevoked } from "@/lib/staff-push/devices";

async function handle(request: NextRequest, remove: boolean) {
  const headers = { "Cache-Control": "no-store" };
  const origin = request.headers.get("origin");
  if (origin && origin !== request.nextUrl.origin) return NextResponse.json({ error: "Same-origin request required" }, { status: 403, headers });
  const session = await readPushSession(request.cookies.get(STAFF_AUTH_COOKIE)?.value);
  if (!session) return NextResponse.json({ error: "Staff sign-in required" }, { status: 401, headers });
  const rate = consumeRateLimit(request, "staff-push-devices", 40, 60_000);
  if (!rate.allowed) return NextResponse.json({ error: "Please wait before trying again" }, { status: 429, headers: { ...headers, "Retry-After": String(rate.retryAfterSeconds) } });
  const input = parsePushDevice(await readJsonBody<Record<string, unknown>>(request, 2048));
  if (!input) return NextResponse.json({ error: "A valid APNs token and environment are required" }, { status: 400, headers });
  try {
    if (remove) await removePushDevice(input, session);
    else await registerPushDevice(input, session);
    return NextResponse.json(remove ? { ok: true } : { ok: true, expiresAt: session.expiresAt }, { headers });
  } catch (error) {
    if (error instanceof PushSessionRevoked) return NextResponse.json({ error: "Staff sign-in required" }, { status: 401, headers });
    return NextResponse.json({ error: PUSH_UNAVAILABLE }, { status: 503, headers });
  }
}
export async function POST(request: NextRequest) { return handle(request, false); }
export async function DELETE(request: NextRequest) { return handle(request, true); }
