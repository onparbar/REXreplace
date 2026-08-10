import { NextRequest, NextResponse } from "next/server";
import {
  isValidStaffToken,
  STAFF_AUTH_COOKIE,
} from "@/lib/staff-auth";

export async function proxy(request: NextRequest) {
  if (request.nextUrl.pathname === "/staff/login") {
    return NextResponse.next();
  }

  const valid = await isValidStaffToken(
    request.cookies.get(STAFF_AUTH_COOKIE)?.value,
  );
  if (valid) return NextResponse.next();

  const login = new URL("/staff/login", request.url);
  login.searchParams.set(
    "next",
    `${request.nextUrl.pathname}${request.nextUrl.search}`,
  );
  return NextResponse.redirect(login);
}

export const config = {
  matcher: ["/staff/:path*"],
};
