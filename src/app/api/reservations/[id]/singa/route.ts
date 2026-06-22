import { NextRequest, NextResponse } from "next/server";
import { addMinutes } from "date-fns";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { normalizeSingaCode, SINGA_CODE_LENGTH } from "@/lib/reservations/codes";
import {
  demoActivateSinga,
  demoGetReservation,
  demoListSinga,
  demoUpdateReservation,
} from "@/lib/reservations/demo-store";
import { rowToSinga, type SingaRow } from "@/lib/reservations/map";
import { createClient } from "@supabase/supabase-js";

function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!.trim();
  return createClient(url, key);
}

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;

  if (!isSupabaseConfigured()) {
    return NextResponse.json({ sessions: demoListSinga(id) });
  }

  const supabase = adminClient();
  const { data, error } = await supabase
    .from("singa_sessions")
    .select("*")
    .eq("reservation_id", id)
    .order("created_at", { ascending: false });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    sessions: (data ?? []).map((row) => rowToSinga(row as SingaRow)),
  });
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const body = (await req.json()) as {
    durationMinutes?: number;
    sessionCode?: string;
    checkIn?: boolean;
    staffActivated?: boolean;
  };

  const durationMinutes = Number(body.durationMinutes);
  if (!durationMinutes || durationMinutes < 5) {
    return NextResponse.json(
      { error: "durationMinutes required (min 5)" },
      { status: 400 },
    );
  }

  let code: string;
  if (body.staffActivated) {
    code = "STAFF";
  } else {
    const normalized = normalizeSingaCode(body.sessionCode ?? "");
    if (!normalized) {
      return NextResponse.json(
        {
          error: `Singa code must be exactly ${SINGA_CODE_LENGTH} characters from admin.singa.com (Codes tab)`,
        },
        { status: 400 },
      );
    }
    code = normalized;
  }
  const now = new Date();
  const expiresAt = addMinutes(now, durationMinutes).toISOString();

  if (!isSupabaseConfigured()) {
    const reservation = demoGetReservation(id);
    if (!reservation) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    if (body.checkIn) {
      demoUpdateReservation(id, { status: "checked_in" });
    }
    const session = demoActivateSinga(id, durationMinutes, code);
    return NextResponse.json({ session, demo: true });
  }

  const supabase = adminClient();

  if (body.checkIn) {
    await supabase
      .from("reservations")
      .update({ status: "checked_in" })
      .eq("id", id);
  }

  const { data, error } = await supabase
    .from("singa_sessions")
    .insert({
      reservation_id: id,
      session_code: code,
      duration_minutes: durationMinutes,
      expires_at: expiresAt,
    })
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ session: rowToSinga(data as SingaRow) });
}
