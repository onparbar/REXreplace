import { NextRequest, NextResponse } from "next/server";
import {
  isValidStaffCode,
  staffSessionToken,
  STAFF_AUTH_COOKIE,
} from "@/lib/staff-auth";
import { readJsonBody } from "@/lib/http-input";
import { consumeRateLimit } from "@/lib/rate-limit";

export async function POST(request: NextRequest) {
  const rate = consumeRateLimit(request, "staff-login", 10, 15 * 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many attempts. Wait before trying again." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }
  const body = await readJsonBody<{ code?: string }>(request);
  if (!body) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  if (!isValidStaffCode(body.code ?? "")) {
    return NextResponse.json({ error: "Incorrect staff code" }, { status: 401 });
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set(STAFF_AUTH_COOKIE, await staffSessionToken(), {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
  return response;
}
