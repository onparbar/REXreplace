import { NextRequest, NextResponse } from "next/server";
import { resourceByCode } from "@/lib/constants";
import { availableSlotsForResource } from "@/lib/reservations/availability";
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

export async function GET(req: NextRequest) {
  const resourceCode = req.nextUrl.searchParams.get("resourceCode")?.trim();
  const date = req.nextUrl.searchParams.get("date")?.slice(0, 10);
  const durationMinutes = Number(
    req.nextUrl.searchParams.get("durationMinutes"),
  );

  if (!resourceCode || !date || !durationMinutes) {
    return NextResponse.json(
      { error: "resourceCode, date, and durationMinutes are required" },
      { status: 400 },
    );
  }

  const resource = resourceByCode(resourceCode);
  if (!resource) {
    return NextResponse.json({ error: "Unknown room" }, { status: 400 });
  }

  let existing = [];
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

  const slots = availableSlotsForResource(
    date,
    resourceCode,
    durationMinutes,
    existing,
  );

  return NextResponse.json({
    resourceCode,
    date,
    durationMinutes,
    slots,
  });
}
