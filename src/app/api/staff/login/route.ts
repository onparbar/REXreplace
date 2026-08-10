import { NextRequest, NextResponse } from "next/server";
import {
  isValidStaffCode,
  staffSessionToken,
  STAFF_AUTH_COOKIE,
} from "@/lib/staff-auth";

export async function POST(request: NextRequest) {
  const body = (await request.json()) as { code?: string };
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
