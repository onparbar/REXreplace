import { NextRequest, NextResponse } from "next/server";
import { isGoTabConfigured } from "@/lib/gotab/config";
import { createDayOfTab, createDepositTab } from "@/lib/gotab/rest";
import { demoGetReservation, demoUpdateReservation } from "@/lib/reservations/demo-store";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createClient } from "@supabase/supabase-js";

function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!.trim();
  return createClient(url, key);
}

async function loadReservation(id: string) {
  if (!isSupabaseConfigured()) {
    return demoGetReservation(id);
  }
  const { data, error } = await adminClient()
    .from("reservations")
    .select("*")
    .eq("id", id)
    .single();
  if (error || !data) return null;
  return rowToReservation(data as ReservationRow);
}

async function saveGotabIds(
  id: string,
  patch: {
    gotabDepositTabUuid?: string;
    gotabTabUuid?: string;
  },
) {
  if (!isSupabaseConfigured()) {
    demoUpdateReservation(id, {
      gotabDepositTabUuid: patch.gotabDepositTabUuid ?? null,
      gotabTabUuid: patch.gotabTabUuid ?? null,
    });
    return;
  }
  await adminClient()
    .from("reservations")
    .update({
      gotab_deposit_tab_uuid: patch.gotabDepositTabUuid,
      gotab_tab_uuid: patch.gotabTabUuid,
    })
    .eq("id", id);
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;

  if (!isGoTabConfigured()) {
    return NextResponse.json(
      { error: "GoTab not configured. See docs/GOTAB_SETUP.md" },
      { status: 503 },
    );
  }

  const reservation = await loadReservation(id);
  if (!reservation) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const body = (await req.json()) as {
    action?: "deposit" | "day_of";
    phoneNumber?: string;
    depositCents?: number;
  };

  try {
    if (body.action === "deposit") {
      const cents = body.depositCents ?? reservation.priceCents;
      const result = await createDepositTab(
        reservation,
        cents,
        body.phoneNumber,
      );
      if (result.tabUuid) {
        await saveGotabIds(id, { gotabDepositTabUuid: result.tabUuid });
      }
      return NextResponse.json({ ok: true, ...result });
    }

    const result = await createDayOfTab(reservation, body.phoneNumber);
    if (result.tabUuid) {
      await saveGotabIds(id, { gotabTabUuid: result.tabUuid });
    }
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "GoTab request failed" },
      { status: 500 },
    );
  }
}
