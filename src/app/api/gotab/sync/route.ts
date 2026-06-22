import { NextRequest, NextResponse } from "next/server";
import { syncGoTabForDay, syncGoTabPendingPayments } from "@/lib/gotab/sync";
import { todayInVenue } from "@/lib/venue-time";

export async function POST(req: NextRequest) {
  const day =
    req.nextUrl.searchParams.get("day") ?? todayInVenue();

  try {
    const pending = await syncGoTabPendingPayments(day);
    const daySync = await syncGoTabForDay(day);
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
