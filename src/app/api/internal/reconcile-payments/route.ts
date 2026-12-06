import { NextRequest, NextResponse } from "next/server";
import { syncGoTabPendingPayments } from "@/lib/gotab/sync";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { todayInVenue } from "@/lib/venue-time";
import { expireUnpaidCheckouts } from "@/lib/booking/checkout-expiration";
import { runReservationDayReminders } from "@/lib/booking/reservation-day-reminders";
import { retryReservationDayExtensions } from "@/lib/booking/reservation-day-extension";
import {
  retryPendingOwnerBookingNotifications,
  type OwnerBookingNotificationRetryResult,
} from "@/lib/booking/owner-booking-notification";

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
  const supabase = createAdminClient();
  const checks = await Promise.all([
    supabase
      .from("reservations")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending_payment")
      .eq("payment_status", "pending"),
    supabase
      .from("reservations")
      .select("id", { count: "exact", head: true })
      .like("notes", "CUSTOMER_MODIFICATION:%"),
    supabase
      .from("reservations")
      .select("id", { count: "exact", head: true })
      .eq("status", "cancelled")
      .eq("payment_status", "pending")
      .like("gotab_sync_status", "%checkout_amount_cents=%"),
    supabase
      .from("reservations")
      .select("id", { count: "exact", head: true })
      .in("gotab_sync_status", [
        "checkout_expiring",
        "checkout_expired_sms_failed",
      ]),
  ]);
  const failed = checks.find((check) => check.error);
  if (failed?.error) throw new Error(failed.error.message);
  return checks.some((check) => (check.count ?? 0) > 0);
}

export async function POST(request: NextRequest) {
  const expected = process.env.STAFF_AUTH_SECRET?.trim() ?? "";
  const actual = request.headers.get("x-onpar-internal-secret")?.trim() ?? "";
  if (!expected || !secretsMatch(actual, expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let dayReminderFailures = 0;
  try {
    await retryReservationDayExtensions();
    const reminders = await runReservationDayReminders();
    dayReminderFailures = reminders.failed;
  } catch {
    dayReminderFailures = 1;
    console.error("[day-reminder] Maintenance failed");
  }

  let bookingEmailRetries: OwnerBookingNotificationRetryResult;
  try {
    bookingEmailRetries = await retryPendingOwnerBookingNotifications(
      request.nextUrl.origin,
    );
  } catch (error) {
    console.error("[email] Paid booking alert retry failed", {
      reason: error instanceof Error ? error.message : "retry_failed",
    });
    bookingEmailRetries = { attempted: 0, sent: 0, skipped: 0, failed: 1 };
  }
  if (!(await hasPendingCheckout())) {
    const ok = bookingEmailRetries.failed === 0 && dayReminderFailures === 0;
    return NextResponse.json(
      {
        ok,
        skipped: "no_pending_checkouts",
        bookingEmailRetries,
        dayReminderFailures,
      },
      { status: ok ? 200 : 502 },
    );
  }

  const result = await syncGoTabPendingPayments(
    todayInVenue(),
    request.nextUrl.origin,
  );
  const expiration =
    result.errors.length === 0
      ? await expireUnpaidCheckouts(request.nextUrl.origin)
      : {
          expired: 0,
          notified: 0,
          notificationFailures: 0,
          gotabVoided: 0,
          gotabVoidFailures: 0,
          paymentDetected: 0,
        };
  const ok =
    result.errors.length === 0 &&
    expiration.notificationFailures === 0 &&
    expiration.gotabVoidFailures === 0 &&
    bookingEmailRetries.failed === 0 && dayReminderFailures === 0;
  return NextResponse.json(
    {
      ok,
      tabsScanned: result.tabsScanned,
      matched: result.matched,
      updated: result.updated,
      errors: result.errors,
      expired: expiration.expired,
      expirationTextsSent: expiration.notified,
      expirationTextFailures: expiration.notificationFailures,
      gotabVoided: expiration.gotabVoided,
      gotabVoidFailures: expiration.gotabVoidFailures,
      paymentDetectedDuringExpiration: expiration.paymentDetected,
      bookingEmailRetries,
      dayReminderFailures,
    },
    { status: ok ? 200 : 502 },
  );
}
