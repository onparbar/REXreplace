import { NextRequest, NextResponse } from "next/server";
import { syncGoTabPendingPayments } from "@/lib/gotab/sync";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { demoGetReservation } from "@/lib/reservations/demo-store";
import { operatingDayInVenue } from "@/lib/venue-time";
import { consumeRateLimit } from "@/lib/rate-limit";
import { parsePendingModification } from "@/lib/reservations/modification-metadata";
import { paymentConfirmationKind, paymentIsFulfilled } from "@/lib/gotab/payment-confirmation";
import { notifyBookingPaid } from "@/lib/booking/fulfill-paid";

const PAYMENT_SYNC_ATTEMPTS = 2;
const PAYMENT_SYNC_DELAY_MS = 250;

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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
  const finalUrl = new URL("/payment-confirmed", request.url);
  const isVipAddonReturn =
    request.nextUrl.searchParams.get("returnTo") === "vip-addons";
  const returnId = request.nextUrl.searchParams.get("returnId")?.trim() ?? "";
  const rate = consumeRateLimit(request, "gotab-return", 20, 10 * 60_000);
  if (!rate.allowed) {
    finalUrl.searchParams.set("payment", "processing");
    return NextResponse.redirect(finalUrl, 303);
  }

  const id = request.nextUrl.searchParams.get("id")?.trim() ?? "";
  const token = request.nextUrl.searchParams.get("token")?.trim() ?? "";
  if (id) finalUrl.searchParams.set("id", id);
  if (token) finalUrl.searchParams.set("token", token);
  if (!id || !token) return NextResponse.redirect(finalUrl, 303);

  try {
    const reservation = await loadReservation(id);
    const expectedToken =
      reservation?.reservationToken ?? reservation?.confirmationCode;
    if (!reservation || token !== expectedToken) {
      return NextResponse.redirect(finalUrl, 303);
    }
    finalUrl.searchParams.set(
      "kind",
      isVipAddonReturn
        ? "vip-addons"
        : paymentConfirmationKind(reservation),
    );

    let paymentConfirmed = isVipAddonReturn
      ? !parsePendingModification(reservation.notes)
      : paymentIsFulfilled(reservation);
    if (reservation.paymentStatus === "paid" && !paymentIsFulfilled(reservation)) {
      await notifyBookingPaid(reservation.id, request.nextUrl.origin);
      const fulfilled = await loadReservation(id);
      paymentConfirmed = Boolean(fulfilled && paymentIsFulfilled(fulfilled));
    }
    for (
      let attempt = 0;
      attempt < PAYMENT_SYNC_ATTEMPTS && !paymentConfirmed;
      attempt += 1
    ) {
      try {
        await syncGoTabPendingPayments(
          operatingDayInVenue(reservation.startsAt),
          request.nextUrl.origin,
        );
      } catch {
        // Re-read below in case payment saved before a notification failed.
      }

      const latest = await loadReservation(id);
      if (isVipAddonReturn && returnId) {
        const original = await loadReservation(returnId);
        paymentConfirmed = Boolean(
          original &&
            !parsePendingModification(original.notes) &&
            original.gotabTabUuid === reservation.gotabTabUuid,
        );
      } else if (latest && paymentIsFulfilled(latest)) {
        paymentConfirmed = true;
      }
      if (!paymentConfirmed && attempt < PAYMENT_SYNC_ATTEMPTS - 1) {
        await wait(PAYMENT_SYNC_DELAY_MS);
      }
    }

    finalUrl.searchParams.set(
      "payment",
      paymentConfirmed ? "complete" : "processing",
    );
  } catch {
    finalUrl.searchParams.set("payment", "processing");
  }
  return NextResponse.redirect(finalUrl, 303);
}
