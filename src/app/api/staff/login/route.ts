import { NextRequest, NextResponse } from "next/server";
import {
  staffSessionToken,
  STAFF_AUTH_COOKIE,
  STAFF_SESSION_MAX_AGE_SECONDS,
} from "@/lib/staff-auth";
import { verifyStaffEmployeePin, StaffEmployeeRosterConfigurationError } from "@/lib/staff-employees";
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
  const body = await readJsonBody<{ code?: unknown }>(request);
  if (!body) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  let employee;
  try {
    employee = verifyStaffEmployeePin(typeof body.code === "string" ? body.code : "");
  } catch (error) {
    if (error instanceof StaffEmployeeRosterConfigurationError) {
      return NextResponse.json({ error: "Employee sign-in is temporarily unavailable" }, { status: 503 });
    }
    throw error;
  }
  if (!employee) return NextResponse.json({ error: "Employee PIN not recognized" }, { status: 401 });

  let token;
  try {
    token = await staffSessionToken(employee);
  } catch {
    return NextResponse.json({ error: "Employee sign-in is temporarily unavailable" }, { status: 503 });
  }

  const response = NextResponse.json({ ok: true, employee }, { headers: { "Cache-Control": "no-store" } });
  response.cookies.set(STAFF_AUTH_COOKIE, token, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: STAFF_SESSION_MAX_AGE_SECONDS,
  });
  return response;
}
