import { NextRequest, NextResponse } from "next/server";
import { requireStaffApi } from "@/lib/staff-request";
import { cleaningLogForRange } from "@/lib/room-cleaning";
import { venueCreatedRangeQueryBounds } from "@/lib/supabase/reservation-queries";

export async function GET(request: NextRequest) {
  const denied = await requireStaffApi(request);
  if (denied) return denied;
  const from = request.nextUrl.searchParams.get("from") ?? "";
  const to = request.nextUrl.searchParams.get("to") ?? "";
  const valid = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day;
  if (!valid(from) || !valid(to) || from > to || (Date.parse(to) - Date.parse(from)) / 86400000 > 365) {
    return NextResponse.json({ error: "Choose a valid date range of up to one year" }, { status: 400 });
  }
  try {
    const bounds = venueCreatedRangeQueryBounds(from, to);
    return NextResponse.json({ entries: await cleaningLogForRange(bounds.start, bounds.endExclusive) }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Could not load the cleaning log. Try refreshing." }, { status: 503 });
  }
}
