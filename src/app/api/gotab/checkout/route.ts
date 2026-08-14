import { NextRequest, NextResponse } from "next/server";
import {
  checkoutDeadlineMs,
  checkoutIsAwaitingPayment,
} from "@/lib/booking/checkout-expiration";
import { checkoutStateFromSyncStatus } from "@/lib/gotab/checkout-state";
import { paymentConfirmationKind } from "@/lib/gotab/payment-confirmation";
import { demoGetReservation } from "@/lib/reservations/demo-store";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { consumeRateLimit } from "@/lib/rate-limit";

async function loadReservation(id: string) {
  if (!isSupabaseConfigured()) return demoGetReservation(id);
  const { data, error } = await createAdminClient()
    .from("reservations")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? rowToReservation(data as ReservationRow) : null;
}

function expiredUrl(request: NextRequest): URL {
  return new URL("/checkout-expired", request.url);
}

function confirmationUrl(
  request: NextRequest,
  reservation: NonNullable<Awaited<ReturnType<typeof loadReservation>>>,
): URL {
  const url = new URL("/payment-confirmed", request.url);
  url.searchParams.set("payment", "complete");
  url.searchParams.set("kind", paymentConfirmationKind(reservation));
  return url;
}

function validGoTabUrl(value: string | null): URL | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (
      url.protocol !== "https:" ||
      (host !== "gotab.io" && !host.endsWith(".gotab.io"))
    ) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  const rate = consumeRateLimit(request, "gotab-checkout", 30, 10 * 60_000);
  if (!rate.allowed) {
    return NextResponse.redirect(expiredUrl(request), 303);
  }

  const id = request.nextUrl.searchParams.get("id")?.trim() ?? "";
  const token = request.nextUrl.searchParams.get("token")?.trim() ?? "";
  if (!id || !token) return NextResponse.redirect(expiredUrl(request), 303);

  try {
    const reservation = await loadReservation(id);
    const expectedToken =
      reservation?.reservationToken ?? reservation?.confirmationCode;
    if (!reservation || token !== expectedToken) {
      return NextResponse.redirect(expiredUrl(request), 303);
    }

    const checkoutState = checkoutStateFromSyncStatus(
      reservation.gotabSyncStatus,
    );
    if (checkoutState?.startsWith("checkout_expir")) {
      return NextResponse.redirect(expiredUrl(request), 303);
    }
    if (
      reservation.paymentStatus === "paid" &&
      !checkoutIsAwaitingPayment(reservation)
    ) {
      return NextResponse.redirect(confirmationUrl(request, reservation), 303);
    }
    if (
      !checkoutIsAwaitingPayment(reservation) ||
      Date.now() >= checkoutDeadlineMs(reservation)
    ) {
      return NextResponse.redirect(expiredUrl(request), 303);
    }

    const goTabUrl = validGoTabUrl(reservation.gotabReference);
    return goTabUrl
      ? NextResponse.redirect(goTabUrl, 303)
      : NextResponse.redirect(expiredUrl(request), 303);
  } catch {
    return NextResponse.redirect(expiredUrl(request), 303);
  }
}
