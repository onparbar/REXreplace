import { NextRequest, NextResponse } from "next/server";
import { syncGoTabPendingPayments } from "@/lib/gotab/sync";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { todayInVenue } from "@/lib/venue-time";
import { checkoutAmountFromSyncStatus } from "@/lib/gotab/checkout-state";

function secretsMatch(actual: string, expected: string): boolean {
  if (!actual || actual.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < actual.length; index += 1) {
    difference |= actual.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return difference === 0;
}

async function hasPendingCheckout(): Promise<boolean> {
  if (!isSupabaseConfigured()) return true;
  const { data, error } = await createAdminClient()
    .from("reservations")
    .select("id, status, gotab_sync_status")
    .or(
      "payment_status.eq.pending,status.eq.pending_payment,notes.like.CUSTOMER_MODIFICATION:%",
    )
    .limit(100);
  if (error) throw new Error(error.message);
  return Boolean(
    data?.some(
      (reservation) =>
        reservation.status !== "cancelled" ||
        checkoutAmountFromSyncStatus(reservation.gotab_sync_status) !== null,
    ),
  );
}

export async function POST(request: NextRequest) {
  const expected = process.env.STAFF_AUTH_SECRET?.trim() ?? "";
  const actual = request.headers.get("x-onpar-internal-secret")?.trim() ?? "";
  if (!expected || !secretsMatch(actual, expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!(await hasPendingCheckout())) {
    return NextResponse.json({ ok: true, skipped: "no_pending_checkouts" });
  }

  const result = await syncGoTabPendingPayments(
    todayInVenue(),
    request.nextUrl.origin,
  );
  return NextResponse.json({
    ok: result.errors.length === 0,
    tabsScanned: result.tabsScanned,
    matched: result.matched,
    updated: result.updated,
    errors: result.errors,
  });
}
