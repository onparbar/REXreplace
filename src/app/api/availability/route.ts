import { NextRequest, NextResponse } from "next/server";
import { resourceByCode } from "@/lib/constants";
import {
  getImportedSchedule,
  mergeImportedReservations,
} from "@/lib/entertainment-schedule/client";
import { bookingSlotsForResource } from "@/lib/reservations/availability";
import {
  demoListReservationsInRange,
} from "@/lib/reservations/demo-store";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import {
  filterRowsByVenueDay,
  venueDayQueryBounds,
} from "@/lib/supabase/reservation-queries";
import type { Reservation } from "@/lib/types/reservation";

function isIsoDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export async function GET(req: NextRequest) {
  const resourceCode = req.nextUrl.searchParams.get("resourceCode")?.trim();
  const date = req.nextUrl.searchParams.get("date")?.slice(0, 10);
  const durationMinutes = Number(
    req.nextUrl.searchParams.get("durationMinutes"),
  );

  if (!resourceCode || !date || !durationMinutes || !isIsoDay(date)) {
    return NextResponse.json(
      { error: "resourceCode, date, and durationMinutes are required" },
      { status: 400 },
    );
  }

  const resource = resourceByCode(resourceCode);
  if (!resource) {
    return NextResponse.json({ error: "Unknown room" }, { status: 400 });
  }
  const durationHours = durationMinutes / 60;
  if (
    !Number.isInteger(durationHours) ||
    durationHours < resource.minHours ||
    durationHours > resource.maxHours ||
    (resource.bookingType === "vip" && durationMinutes !== 120)
  ) {
    return NextResponse.json(
      {
        error:
          resource.bookingType === "vip"
            ? "VIP seating is reserved for two hours"
            : `Duration must be a full hour between ${resource.minHours} and ${resource.maxHours} hours`,
      },
      { status: 400 },
    );
  }

  let existing: Reservation[] = [];
  if (!isSupabaseConfigured()) {
    existing = demoListReservationsInRange(date, date);
  } else {
    const supabase = createAdminClient();
    const { start, end } = venueDayQueryBounds(date);
    const { data, error } = await supabase
      .from("reservations")
      .select("*")
      .eq("resource_code", resourceCode)
      .gte("starts_at", start)
      .lte("starts_at", end);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    existing = filterRowsByVenueDay((data ?? []) as ReservationRow[], date).map(
      (row) => rowToReservation(row),
    );
  }

  let schedule;
  try {
    schedule = await getImportedSchedule(date, date);
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "External room schedule is temporarily unavailable",
      },
      { status: 503 },
    );
  }

  const allReservations = mergeImportedReservations(
    existing,
    schedule.reservations,
  );
  const slots = bookingSlotsForResource(
    date,
    resourceCode,
    durationMinutes,
    allReservations,
  );

  return NextResponse.json({
    resourceCode,
    date,
    durationMinutes,
    slots,
    scheduleHealth: schedule.health,
  });
}
