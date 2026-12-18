import { NextRequest, NextResponse } from "next/server";
import { consumeRateLimit } from "@/lib/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { reservationCheckoutTabUuid } from "@/lib/gotab/match";
import { gotabGraphQL } from "@/lib/gotab/client";
import { getGoTabConfig } from "@/lib/gotab/config";
import { roomPurchaseCandidate, verifiedRoomReceipt, type RoomPaymentProof } from "@/lib/ads/paid-room-receipt";

const PAYMENT_PROOF_QUERY = `query RoomAdsPayment($locationUuid: String!, $tabsCondition: TabCondition, $paymentsListCondition: PaymentCondition) {
  location(locationUuid: $locationUuid) {
    tabs(first: 1, condition: $tabsCondition) {
      nodes { tabUuid status total paymentsList(condition: $paymentsListCondition) { subtotal totalAmount tipAmount } }
    }
  }
}`;

function reply(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}

/** Read-only measurement: never changes a booking, payment, or notification. */
export async function POST(request: NextRequest) {
  const rate = consumeRateLimit(request, "ads-room-receipt", 12, 10 * 60_000);
  if (!rate.allowed) return reply({ receipt: null }, 429);
  try {
    const { id, token } = await request.json() as { id?: unknown; token?: unknown };
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(id) || typeof token !== "string" || !token || token.length > 128) return reply({ receipt: null }, 400);
    if (!isSupabaseConfigured()) return reply({ receipt: null });
    const { data, error } = await createAdminClient().from("reservations").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error("Receipt lookup unavailable");
    if (!data) return reply({ receipt: null }, 404);
    const reservation = rowToReservation(data as ReservationRow);
    if (token !== (reservation.reservationToken ?? reservation.confirmationCode)) return reply({ receipt: null }, 404);
    if (!roomPurchaseCandidate(reservation)) return reply({ receipt: null, retryable: reservation.status === "pending_payment" });
    const proof = await gotabGraphQL<{ location?: { tabs?: { nodes?: RoomPaymentProof[] } } }>(PAYMENT_PROOF_QUERY, {
      locationUuid: getGoTabConfig().locationUuid,
      tabsCondition: { tabUuid: reservationCheckoutTabUuid(reservation) },
      paymentsListCondition: { status: "SUCCESS" },
    });
    const receipt = verifiedRoomReceipt(reservation, proof.location?.tabs?.nodes?.[0] ?? null);
    return reply({ receipt, retryable: !receipt });
  } catch {
    // Tracking outages must not affect payment fulfillment or expose provider data.
    return reply({ receipt: null, retryable: true }, 503);
  }
}
