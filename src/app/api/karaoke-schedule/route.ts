import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { RESOURCES } from "@/lib/constants";
import { getImportedSchedule, mergeImportedReservations } from "@/lib/entertainment-schedule/client";
import { isCompletedKioskExtension } from "@/lib/reservations/kiosk-extension-metadata";
import { demoListReservations } from "@/lib/reservations/demo-store";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { fetchReservationsForVenueDay } from "@/lib/supabase/reservation-queries";
import { operatingDayInVenue, todayInVenue, VENUE_TIMEZONE } from "@/lib/venue-time";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

export async function GET(request: NextRequest) {
  const expected = process.env.KARAOKE_SCHEDULE_API_TOKEN?.trim();
  if (!expected) return NextResponse.json({ error: "Karaoke schedule API is not configured" }, { status: 503, headers });
  const supplied = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1]?.trim() ?? "";
  const actualBytes = Buffer.from(supplied);
  const expectedBytes = Buffer.from(expected);
  if (!supplied || actualBytes.length !== expectedBytes.length || !timingSafeEqual(actualBytes, expectedBytes)) {
    return NextResponse.json({ error: "A valid bearer token is required" }, { status: 401, headers: { ...headers, "WWW-Authenticate": "Bearer" } });
  }

  const date = request.nextUrl.searchParams.get("date") ?? todayInVenue();
  const parsed = new Date(`${date}T12:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    return NextResponse.json({ error: "date must be a valid YYYY-MM-DD" }, { status: 400, headers });
  }
  if (process.env.NODE_ENV === "production" && !isSupabaseConfigured()) {
    return NextResponse.json({ error: "Karaoke schedule is temporarily unavailable" }, { status: 503, headers });
  }

  try {
    const local = isSupabaseConfigured()
      ? await fetchReservationsForVenueDay(date)
      : demoListReservations(date);
    let reservations = local;
    let scheduleHealth: string = "unavailable";
    let scheduleFetchedAt: string | null = null;
    try {
      const schedule = await getImportedSchedule(date, date);
      reservations = mergeImportedReservations(local, schedule.reservations);
      scheduleHealth = schedule.health;
      scheduleFetchedAt = schedule.fetchedAt;
    } catch {
      // Match the staff calendar's partial-data behavior without hiding an upstream outage.
    }

    const bookings = reservations.filter((reservation) =>
      reservation.bookingType === "karaoke" &&
      operatingDayInVenue(reservation.startsAt) === date &&
      reservation.paymentStatus === "paid" &&
      reservation.status !== "cancelled" && reservation.status !== "no_show" &&
      !isCompletedKioskExtension(reservation.notes),
    ).sort((a, b) => a.startsAt.localeCompare(b.startsAt));

    return NextResponse.json({
      date,
      timeZone: VENUE_TIMEZONE,
      generatedAt: new Date().toISOString(),
      complete: scheduleHealth === "fresh",
      scheduleHealth,
      scheduleFetchedAt,
      bookingCount: bookings.length,
      rooms: RESOURCES.filter((room) => room.bookingType === "karaoke").map((room) => ({
        code: room.code,
        name: room.name,
        capacity: room.capacityMax,
        bookings: bookings.filter((booking) => booking.resourceCode === room.code).map((booking) => ({
          id: booking.id,
          title: booking.guestName,
          startsAt: booking.startsAt,
          endsAt: booking.endsAt,
          partySize: booking.partySize,
          status: booking.status,
          source: booking.id.startsWith("tripleseat-") ? "eventhost" : "booking",
        })),
      })),
    }, { headers });
  } catch {
    return NextResponse.json({ error: "Karaoke schedule is temporarily unavailable" }, { status: 503, headers });
  }
}
