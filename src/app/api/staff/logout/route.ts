import { NextRequest, NextResponse } from "next/server";
import { STAFF_AUTH_COOKIE } from "@/lib/staff-auth";
import { revokePushSession } from "@/lib/staff-push/devices";

export async function POST(request: NextRequest) {
  try {
    await revokePushSession(request.cookies.get(STAFF_AUTH_COOKIE)?.value);
  } catch {
    return NextResponse.json({ error: "Could not sign out. Please try again." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  const response = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  response.cookies.set(STAFF_AUTH_COOKIE, "", {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
  return response;
}
