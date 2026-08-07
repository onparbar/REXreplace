import { NextRequest, NextResponse } from "next/server";
import {
  loadCustomerModifyReservation,
  modifyReservationTime,
} from "@/lib/reservations/customer-modify";
import { ON_PAR_KARAOKE_FAQ_URL } from "@/lib/reservations/customer-links";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const token = req.nextUrl.searchParams.get("token") ?? "";
  const date = req.nextUrl.searchParams.get("date");

  try {
    const payload = await loadCustomerModifyReservation(id, token, date);
    return NextResponse.json({
      ...payload,
      faqUrl: ON_PAR_KARAOKE_FAQ_URL,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Could not load reservation" },
      { status: 400 },
    );
  }
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const body = (await req.json()) as {
    token?: string;
    startsAt?: string;
  };

  if (!body.startsAt) {
    return NextResponse.json(
      { error: "Choose an available time" },
      { status: 400 },
    );
  }

  try {
    const payload = await modifyReservationTime(
      id,
      body.token ?? "",
      body.startsAt,
    );
    return NextResponse.json({
      ...payload,
      faqUrl: ON_PAR_KARAOKE_FAQ_URL,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Could not modify reservation" },
      { status: 400 },
    );
  }
}
