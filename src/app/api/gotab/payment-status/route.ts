import { NextRequest, NextResponse } from "next/server";
import { consumeRateLimit } from "@/lib/rate-limit";
import { demoGetReservation } from "@/lib/reservations/demo-store";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { parsePendingModification } from "@/lib/reservations/modification-metadata";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { syncGoTabPendingPayments } from "@/lib/gotab/sync";
import {
  paymentConfirmationKind,
  paymentIsFulfilled,
  validPaymentConfirmationKind,
} from "@/lib/gotab/payment-confirmation";
import { operatingDayInVenue } from "@/lib/venue-time";
import { notifyBookingPaid } from "@/lib/booking/fulfill-paid";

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

export async function GET(request: NextRequest) {
  const rate = consumeRateLimit(request, "gotab-payment-status", 30, 10 * 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Payment status is being checked too frequently" },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const id = request.nextUrl.searchParams.get("id")?.trim() ?? "";
  const token = request.nextUrl.searchParams.get("token")?.trim() ?? "";
  const requestedKind = request.nextUrl.searchParams.get("kind");
  if (!id || !token) {
    return NextResponse.json({ error: "Missing payment reference" }, { status: 400 });
  }

  try {
    let reservation = await loadReservation(id);
    const expectedToken =
      reservation?.reservationToken ?? reservation?.confirmationCode;
    if (!reservation || token !== expectedToken) {
      return NextResponse.json({ error: "Payment reference not found" }, { status: 404 });
    }

    const kind = validPaymentConfirmationKind(requestedKind)
      ? requestedKind
      : paymentConfirmationKind(reservation);
    if (reservation.paymentStatus === "paid" && !paymentIsFulfilled(reservation)) {
      await notifyBookingPaid(reservation.id, request.nextUrl.origin);
      reservation = (await loadReservation(id)) ?? reservation;
    }
    let confirmed =
      kind === "vip-addons"
        ? !parsePendingModification(reservation.notes)
        : paymentIsFulfilled(reservation);

    if (!confirmed) {
      await syncGoTabPendingPayments(
        operatingDayInVenue(reservation.startsAt),
        request.nextUrl.origin,
      );
      reservation = await loadReservation(id);
      confirmed = Boolean(
        reservation &&
          (kind === "vip-addons"
            ? !parsePendingModification(reservation.notes)
            : paymentIsFulfilled(reservation)),
      );
    }

    return NextResponse.json(
      { confirmed, kind },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { confirmed: false, error: "Payment is still syncing" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
