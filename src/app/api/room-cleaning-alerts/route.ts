import { NextRequest, NextResponse } from "next/server";
import {
  getReservationById,
  matchesCheckInPhone,
} from "@/lib/booking/checkin";
import { readJsonBody } from "@/lib/http-input";
import { consumeRateLimit } from "@/lib/rate-limit";
import {
  listRoomCleaningAlerts,
  markGuestReadyForCleaning,
  markRoomCleaned,
} from "@/lib/room-cleaning";
import { requireStaffApi } from "@/lib/staff-request";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { readStaffSession, STAFF_AUTH_COOKIE } from "@/lib/staff-auth";

export async function GET(request: NextRequest) {
  const unauthorized = await requireStaffApi(request);
  if (unauthorized) return unauthorized;
  try {
    return NextResponse.json(
      { alerts: await listRoomCleaningAlerts() },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not load room cleaning alerts",
      },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  const rate = consumeRateLimit(
    request,
    "kiosk-room-cleaning-alert",
    12,
    2 * 60_000,
  );
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Staff have already been alerted. Please wait a moment." },
      {
        status: 429,
        headers: { "Retry-After": String(rate.retryAfterSeconds) },
      },
    );
  }

  const body = await readJsonBody<{
    reservationId?: string;
    contact?: string;
  }>(request);
  const reservationId = body?.reservationId?.trim();
  const contact = body?.contact?.trim();
  if (!reservationId || !contact) {
    return NextResponse.json({ error: "Booking details required" }, { status: 400 });
  }

  try {
    const reservation = await getReservationById(
      reservationId,
      !isSupabaseConfigured(),
    );
    if (
      !reservation ||
      !matchesCheckInPhone(reservation, contact) ||
      reservation.bookingType !== "karaoke" ||
      reservation.paymentStatus !== "paid" ||
      reservation.status !== "confirmed"
    ) {
      throw new Error("No eligible booking found for that phone number");
    }

    const alert = await markGuestReadyForCleaning(reservation);
    return NextResponse.json({
      ok: true,
      resourceCode: alert.resourceCode,
      resourceName: alert.resourceName,
      guestReadyAt: alert.guestReadyAt,
    });
  } catch (error) {
    const message =
      error instanceof Error &&
      (error.message === "No eligible booking found for that phone number" ||
        error.message === "This room no longer needs a cleaning alert")
        ? error.message
        : "Could not alert staff about this room";
    return NextResponse.json(
      { error: message },
      { status: 400 },
    );
  }
}

export async function DELETE(request: NextRequest) {
  const unauthorized = await requireStaffApi(request);
  if (unauthorized) return unauthorized;
  const employee = await readStaffSession(request.cookies.get(STAFF_AUTH_COOKIE)?.value);
  if (!employee) return NextResponse.json({ error: "Employee sign-in required" }, { status: 401 });
  const id = request.nextUrl.searchParams.get("id")?.trim();
  if (!id) {
    return NextResponse.json({ error: "Cleaning alert id required" }, { status: 400 });
  }

  try {
    await markRoomCleaned(id, employee.name);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not mark the room cleaned",
      },
      { status: 500 },
    );
  }
}
