import { NextRequest, NextResponse } from "next/server";
import { syncGoTabForDay, syncGoTabPendingPayments } from "@/lib/gotab/sync";
import { todayInVenue } from "@/lib/venue-time";
import { requireStaffApi } from "@/lib/staff-request";

export async function POST(req: NextRequest) {
  const unauthorized = await requireStaffApi(req);
  if (unauthorized) return unauthorized;
  const day =
    req.nextUrl.searchParams.get("day") ?? todayInVenue();
  const origin = req.nextUrl.origin;

  try {
    const pending = await syncGoTabPendingPayments(day, origin);
    const daySync = await syncGoTabForDay(day, origin);
    return NextResponse.json({
      ...pending,
      updated: pending.updated + daySync.updated,
      matched: pending.matched + daySync.matched,
      tabsScanned: pending.tabsScanned + daySync.tabsScanned,
      daySync,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Sync failed" },
      { status: 500 },
    );
  }
}
