import "server-only";

import { NextRequest, NextResponse } from "next/server";
import {
  isValidPricingAdminToken,
  PRICING_ADMIN_AUTH_COOKIE,
} from "@/lib/admin-auth";

export async function requirePricingAdminApi(
  request: NextRequest,
): Promise<NextResponse | null> {
  const valid = await isValidPricingAdminToken(
    request.cookies.get(PRICING_ADMIN_AUTH_COOKIE)?.value,
  );
  return valid
    ? null
    : NextResponse.json({ error: "Admin sign-in required" }, { status: 401 });
}

export function hasSameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  return !origin || origin === request.nextUrl.origin;
}
