import { NextRequest, NextResponse } from "next/server";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { normalizeSingaCode, SINGA_CODE_LENGTH } from "@/lib/reservations/codes";
import {
  demoActivateSinga,
  demoGetReservation,
  demoListSinga,
  demoUpdateReservation,
} from "@/lib/reservations/demo-store";
import { rowToReservation, rowToSinga, type ReservationRow, type SingaRow } from "@/lib/reservations/map";
import {
  adjustSingaSession,
  checkInWithSinga,
  endSingaSession,
} from "@/lib/singa/session";
import { isSessionLive } from "@/lib/singa/session-utils";

async function loadReservation(id: string) {
  const demo = !isSupabaseConfigured();
  if (demo) {
    return { reservation: demoGetReservation(id), demo: true };
  }

  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("reservations")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (error) return { reservation: null, demo: false, error: error.message };
  if (!data) return { reservation: null, demo: false };
  return {
    reservation: rowToReservation(data as ReservationRow),
    demo: false,
  };
}

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;

  if (!isSupabaseConfigured()) {
    return NextResponse.json({ sessions: demoListSinga(id) });
  }

  const supabase = createAdminClient();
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
    autoGenerate?: boolean;
    durationMinutes?: number;
    sessionCode?: string;
    checkIn?: boolean;
    staffActivated?: boolean;
  };

  const loaded = await loadReservation(id);
  if (loaded.error) {
    return NextResponse.json({ error: loaded.error }, { status: 500 });
  }
  if (!loaded.reservation) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (loaded.reservation.paymentStatus !== "paid") {
    return NextResponse.json(
      { error: "Payment must be complete before Singa check-in" },
      { status: 400 },
    );
  }

  if (body.autoGenerate) {
    try {
      const result = await checkInWithSinga(loaded.reservation, loaded.demo);
      return NextResponse.json({
        session: result.session,
        remainingMinutes: result.remainingMinutes,
        demo: loaded.demo,
      });
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : "Check-in failed" },
        { status: 400 },
      );
    }
  }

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

  if (loaded.demo) {
    if (body.checkIn) {
      demoUpdateReservation(id, { status: "checked_in" });
    }
    const session = demoActivateSinga(id, durationMinutes, code);
    return NextResponse.json({ session, demo: true });
  }

  const supabase = createAdminClient();

  if (body.checkIn) {
    await supabase
      .from("reservations")
      .update({ status: "checked_in" })
      .eq("id", id);
  }

  const now = new Date();
  const { data, error } = await supabase
    .from("singa_sessions")
    .insert({
      reservation_id: id,
      session_code: code,
      duration_minutes: durationMinutes,
      activated_at: now.toISOString(),
      expires_at: new Date(
        now.getTime() + durationMinutes * 60_000,
      ).toISOString(),
    })
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ session: rowToSinga(data as SingaRow) });
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const body = (await req.json()) as {
    sessionId?: string;
    adjustMinutes?: number;
    endSession?: boolean;
  };

  const loaded = await loadReservation(id);
  if (!loaded.reservation) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const sessions = loaded.demo
    ? demoListSinga(id)
    : (
        await createAdminClient()
          .from("singa_sessions")
          .select("*")
          .eq("reservation_id", id)
          .order("created_at", { ascending: false })
      ).data?.map((row) => rowToSinga(row as SingaRow)) ?? [];

  const session =
    sessions.find((s) => s.id === body.sessionId) ?? sessions[0] ?? null;

  if (!session) {
    return NextResponse.json({ error: "No active session" }, { status: 404 });
  }

  if (!isSessionLive(session)) {
    return NextResponse.json({ error: "Session already ended" }, { status: 400 });
  }

  try {
    if (body.endSession) {
      const ended = await endSingaSession(
        loaded.reservation,
        session,
        loaded.demo,
      );
      return NextResponse.json({ session: ended, demo: loaded.demo });
    }

    const adjustMinutes = Number(body.adjustMinutes);
    if (!adjustMinutes || Number.isNaN(adjustMinutes)) {
      return NextResponse.json(
        { error: "adjustMinutes or endSession required" },
        { status: 400 },
      );
    }

    const updated = await adjustSingaSession(
      loaded.reservation,
      session,
      adjustMinutes,
      loaded.demo,
    );
    return NextResponse.json({ session: updated, demo: loaded.demo });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Update failed" },
      { status: 400 },
    );
  }
}
