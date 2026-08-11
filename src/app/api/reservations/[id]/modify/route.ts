import { NextRequest, NextResponse } from "next/server";
import {
  loadCustomerModifyReservation,
  modifyReservation,
} from "@/lib/reservations/customer-modify";
import { ON_PAR_KARAOKE_FAQ_URL } from "@/lib/reservations/customer-links";
import { readJsonBody } from "@/lib/http-input";
import { consumeRateLimit } from "@/lib/rate-limit";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const token = req.nextUrl.searchParams.get("token") ?? "";
  const date = req.nextUrl.searchParams.get("date");
  const resourceCode = req.nextUrl.searchParams.get("resourceCode");
  const durationMinutes = Number(
    req.nextUrl.searchParams.get("durationMinutes"),
  );

  try {
    const payload = await loadCustomerModifyReservation(
      id,
      token,
      date,
      resourceCode,
      durationMinutes,
    );
    return NextResponse.json({
      ...payload,
      faqUrl: ON_PAR_KARAOKE_FAQ_URL,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Could not load reservation" },
      {
        status:
          e instanceof Error && e.message.includes("schedule is unavailable")
            ? 503
            : 400,
      },
    );
  }
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const rate = consumeRateLimit(req, "modify-reservation", 20, 10 * 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many change attempts. Please wait before trying again." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }
  const body = await readJsonBody<{
    token?: string;
    startsAt?: string;
    resourceCode?: string;
    durationMinutes?: number;
  }>(req);
  if (!body) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

  if (!body.startsAt || !body.resourceCode || !body.durationMinutes) {
    return NextResponse.json(
      { error: "Choose an available room, duration, and time" },
      { status: 400 },
    );
  }

  try {
    const payload = await modifyReservation(
      id,
      body.token ?? "",
      {
        startsAt: body.startsAt,
        resourceCode: body.resourceCode,
        durationMinutes: Number(body.durationMinutes),
      },
      req.nextUrl.origin,
    );
    return NextResponse.json({
      ...payload,
      faqUrl: ON_PAR_KARAOKE_FAQ_URL,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Could not modify reservation" },
      {
        status:
          e instanceof Error && e.message.includes("schedule is unavailable")
            ? 503
            : 400,
      },
    );
  }
}
