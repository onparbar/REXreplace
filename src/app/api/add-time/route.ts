import { NextRequest, NextResponse } from "next/server";
import { authorizeReservationDayLink, createReservationDayCheckout, getReservationDayExtensionOptions } from "@/lib/booking/reservation-day-extension";
import { readJsonBody } from "@/lib/http-input";
import { consumeRateLimit } from "@/lib/rate-limit";
import { formatTimeRange } from "@/lib/format";
import { VENUE_TIMEZONE } from "@/lib/venue-time";

const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
export async function GET(req: NextRequest) {
  if (!consumeRateLimit(req, "day-extension-read", 40, 600_000).allowed) return NextResponse.json({ error: "Please wait before trying again" }, { status: 429, headers });
  try {
    const source = await authorizeReservationDayLink(req.nextUrl.searchParams.get("id") ?? "", req.nextUrl.searchParams.get("token") ?? "");
    const options = await getReservationDayExtensionOptions(source);
    return NextResponse.json({ roomName: source.resourceName, time: formatTimeRange(source.startsAt, source.endsAt),
      date: new Intl.DateTimeFormat("en-US", { timeZone: VENUE_TIMEZONE, weekday: "long", month: "long", day: "numeric" }).format(new Date(source.startsAt)),
      startsAt: source.startsAt, ...options }, { headers });
  } catch {
    return NextResponse.json({ error: "Extra time is unavailable or this link has expired. Your existing reservation is unchanged. Please ask staff for help." }, { status: 409, headers });
  }
}

export async function POST(req: NextRequest) {
  const origin = req.headers.get("origin");
  if (!origin || origin !== req.nextUrl.origin) return NextResponse.json({ error: "Invalid request" }, { status: 403, headers });
  if (!consumeRateLimit(req, "day-extension-checkout", 8, 600_000).allowed) return NextResponse.json({ error: "Please wait before trying again" }, { status: 429, headers });
  const body = await readJsonBody<{ id?: string; token?: string; hours?: number }>(req);
  if (!body || typeof body.id !== "string" || typeof body.token !== "string" || ![1, 2, 3].includes(body.hours ?? 0)) return NextResponse.json({ error: "Choose valid extra time" }, { status: 400, headers });
  try {
    const source = await authorizeReservationDayLink(body.id, body.token);
    const payUrl = await createReservationDayCheckout(source, body.hours!);
    return NextResponse.json({ payUrl }, { headers });
  } catch {
    return NextResponse.json({ error: "Checkout could not be opened. Refresh availability to resume an existing checkout or check for conflicts. Your original reservation is unchanged." }, { status: 409, headers });
  }
}
