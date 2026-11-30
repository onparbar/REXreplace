import { NextResponse } from "next/server";
import { KARAOKE_DEFAULT_BOOKING_HOURS } from "@/lib/constants";
import { KIOSK_ROOM_SEARCH_DAYS, nextKioskRoomChoices } from "@/lib/booking/kiosk-room-choices";
import { getImportedSchedule, mergeImportedReservations } from "@/lib/entertainment-schedule/client";
import { getVenuePricingSnapshot } from "@/lib/pricing-config-store";
import { demoListReservationsInRange } from "@/lib/reservations/demo-store";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { fetchReservationsForVenueRange } from "@/lib/supabase/reservation-queries";
import { operatingDayNowInVenue } from "@/lib/venue-time";

export async function GET() {
  const from = operatingDayNowInVenue();
  const lastDay = new Date(`${from}T12:00:00Z`);
  lastDay.setUTCDate(lastDay.getUTCDate() + KIOSK_ROOM_SEARCH_DAYS - 1);
  const to = lastDay.toISOString().slice(0, 10);
  try {
    const [local, external, pricing] = await Promise.all([
      isSupabaseConfigured() ? fetchReservationsForVenueRange(from, to) : Promise.resolve(demoListReservationsInRange(from, to)),
      getImportedSchedule(from, to, { requireFresh: true }),
      getVenuePricingSnapshot(),
    ]);
    if (external.health === "stale" || (external.health === "unconfigured" && process.env.NODE_ENV === "production")) {
      throw new Error("Schedule not verified");
    }
    return NextResponse.json({
      from, to, generatedAt: new Date().toISOString(), durationMinutes: KARAOKE_DEFAULT_BOOKING_HOURS * 60,
      rooms: nextKioskRoomChoices(from, mergeImportedReservations(local, external.reservations), pricing.config),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "We could not verify room availability. Please refresh or ask a staff member." },
      { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
