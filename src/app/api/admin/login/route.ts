import { NextRequest, NextResponse } from "next/server";
import {
  isValidPricingAdminPassword,
  pricingAdminSessionToken,
  PRICING_ADMIN_AUTH_COOKIE,
} from "@/lib/admin-auth";
import { readJsonBody } from "@/lib/http-input";
import { consumeRateLimit } from "@/lib/rate-limit";

export async function POST(request: NextRequest) {
  const rate = consumeRateLimit(request, "pricing-admin-login", 8, 15 * 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many attempts. Wait before trying again." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const body = await readJsonBody<{ password?: string }>(request);
  if (!body) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  try {
    if (!(await isValidPricingAdminPassword(body.password ?? ""))) {
      return NextResponse.json({ error: "Incorrect password" }, { status: 401 });
    }
  } catch {
    return NextResponse.json(
      { error: "Admin access is not configured" },
      { status: 503 },
    );
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set(
    PRICING_ADMIN_AUTH_COOKIE,
    await pricingAdminSessionToken(),
    {
      httpOnly: true,
      sameSite: "strict",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 12,
    },
  );
  return response;
}
