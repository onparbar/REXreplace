import { NextRequest, NextResponse } from "next/server";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import {
  demoGetReservation,
  demoUpdateReservation,
} from "@/lib/reservations/demo-store";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { createClient } from "@supabase/supabase-js";

function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!.trim();
  return createClient(url, key);
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const body = (await req.json()) as {
    status?: string;
    paymentStatus?: string;
  };

  if (!isSupabaseConfigured()) {
    const updated = demoUpdateReservation(id, {
      ...(body.status
        ? {
            status: body.status as Parameters<
              typeof demoUpdateReservation
            >[1]["status"],
          }
        : {}),
      ...(body.paymentStatus
        ? {
            paymentStatus: body.paymentStatus as Parameters<
              typeof demoUpdateReservation
            >[1]["paymentStatus"],
          }
        : {}),
    });
    if (!updated) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    return NextResponse.json({ reservation: updated });
  }

  const patch: Record<string, string> = {};
  if (body.status) patch.status = body.status;
  if (body.paymentStatus) patch.payment_status = body.paymentStatus;

  const supabase = adminClient();
  const { data, error } = await supabase
    .from("reservations")
    .update(patch)
    .eq("id", id)
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    reservation: rowToReservation(data as ReservationRow),
  });
}

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;

  if (!isSupabaseConfigured()) {
    const r = demoGetReservation(id);
    if (!r) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ reservation: r });
  }

  const supabase = adminClient();
  const { data, error } = await supabase
    .from("reservations")
    .select("*")
    .eq("id", id)
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    reservation: rowToReservation(data as ReservationRow),
  });
}
