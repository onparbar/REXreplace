import { NextRequest, NextResponse } from "next/server";
import { syncGoTabPendingPayments } from "@/lib/gotab/sync";
import { normalizePhone } from "@/lib/phone";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { demoGetReservation } from "@/lib/reservations/demo-store";
import { operatingDayInVenue } from "@/lib/venue-time";
import { consumeRateLimit } from "@/lib/rate-limit";

const PAYMENT_SYNC_ATTEMPTS = 3;
const PAYMENT_SYNC_DELAY_MS = 750;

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
  const checkinUrl = new URL("/checkin", request.url);
  const rate = consumeRateLimit(request, "gotab-return", 20, 10 * 60_000);
  if (!rate.allowed) {
    checkinUrl.searchParams.set("payment", "processing");
    return NextResponse.redirect(checkinUrl, 303);
  }

  const id = request.nextUrl.searchParams.get("id")?.trim() ?? "";
  const token = request.nextUrl.searchParams.get("token")?.trim() ?? "";
  if (!id || !token) return NextResponse.redirect(checkinUrl, 303);

  try {
    const reservation = await loadReservation(id);
    const expectedToken =
      reservation?.reservationToken ?? reservation?.confirmationCode;
    if (!reservation || token !== expectedToken) {
      return NextResponse.redirect(checkinUrl, 303);
    }

    if (reservation.guestPhone) {
      checkinUrl.searchParams.set(
        "phone",
        normalizePhone(reservation.guestPhone).replace(/^\+1/, ""),
      );
    }

    let paymentConfirmed = reservation.paymentStatus === "paid";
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
      paymentConfirmed = latest?.paymentStatus === "paid";
      if (!paymentConfirmed && attempt < PAYMENT_SYNC_ATTEMPTS - 1) {
        await wait(PAYMENT_SYNC_DELAY_MS);
      }
    }

    checkinUrl.searchParams.set(
      "payment",
      paymentConfirmed ? "complete" : "processing",
    );
  } catch {
    checkinUrl.searchParams.set("payment", "processing");
  }
  return NextResponse.redirect(checkinUrl, 303);
}
