import { timingSafeEqual } from "node:crypto";
import { addDays, format } from "date-fns";
import { NextRequest, NextResponse } from "next/server";
import { buildVipPrepFeed } from "@/lib/vip-prep-feed";
import { todayInVenue } from "@/lib/venue-time";

const MAX_RANGE_DAYS = 31;

function unauthorized() {
  return NextResponse.json(
    { error: "A valid bearer token is required" },
    {
      status: 401,
      headers: {
        "Cache-Control": "no-store",
        "WWW-Authenticate": "Bearer",
      },
    },
  );
}

function tokensMatch(actual: string, expected: string): boolean {
  const actualBuffer = Buffer.from(actual);
  const expectedBuffer = Buffer.from(expected);
  return (
    actualBuffer.length === expectedBuffer.length &&
    timingSafeEqual(actualBuffer, expectedBuffer)
  );
}

function validateRange(from: string, to: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    throw new Error("from and to must use YYYY-MM-DD");
  }
  const fromMs = Date.parse(`${from}T12:00:00Z`);
  const toMs = Date.parse(`${to}T12:00:00Z`);
  const rangeDays = Math.floor((toMs - fromMs) / 86_400_000);
  if (!Number.isFinite(rangeDays) || rangeDays < 0) {
    throw new Error("to must be on or after from");
  }
  if (rangeDays > MAX_RANGE_DAYS) {
    throw new Error(`Date range cannot exceed ${MAX_RANGE_DAYS} days`);
  }
}

export async function GET(req: NextRequest) {
  const configuredToken = process.env.VIP_PREP_API_TOKEN?.trim();
  if (!configuredToken) {
    return NextResponse.json(
      { error: "VIP prep API is not configured" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  const authorization = req.headers.get("authorization") ?? "";
  const suppliedToken = authorization.startsWith("Bearer ")
    ? authorization.slice(7).trim()
    : "";
  if (!suppliedToken || !tokensMatch(suppliedToken, configuredToken)) {
    return unauthorized();
  }

  const defaultFrom = todayInVenue();
  const from = req.nextUrl.searchParams.get("from") ?? defaultFrom;
  const to =
    req.nextUrl.searchParams.get("to") ??
    format(addDays(new Date(`${from}T12:00:00Z`), 7), "yyyy-MM-dd");

  try {
    validateRange(from, to);
    const payload = await buildVipPrepFeed(from, to);
    return NextResponse.json(payload, {
      headers: {
        "Cache-Control": "private, no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "VIP prep query failed" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
}
