import { NextRequest, NextResponse } from "next/server";
import {
  createKioskExtensionCheckout,
  getKioskExtensionOptions,
} from "@/lib/booking/kiosk-extension";
import { readJsonBody } from "@/lib/http-input";
import { consumeRateLimit } from "@/lib/rate-limit";

export async function POST(req: NextRequest) {
  const rate = consumeRateLimit(req, "checkin-extension", 12, 10 * 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many attempts. Please wait before requesting more time." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }
  const body = await readJsonBody<{
    action?: "options" | "checkout";
    phone?: string;
    resourceCode?: string;
    durationMinutes?: number;
  }>(req);
  if (!body) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const phone = body.phone?.trim() ?? "";
  const durationMinutes = Number(body.durationMinutes);

  if (!phone || !durationMinutes) {
    return NextResponse.json(
      { error: "Phone number and extra time are required" },
      { status: 400 },
    );
  }

  try {
    if (body.action === "checkout") {
      if (!body.resourceCode?.trim()) {
        return NextResponse.json(
          { error: "Choose an available room" },
          { status: 400 },
        );
      }
      const result = await createKioskExtensionCheckout({
        phone,
        resourceCode: body.resourceCode.trim(),
        durationMinutes,
        checkoutOrigin: req.nextUrl.origin,
      });
      return NextResponse.json({
        ok: true,
        reservationId: result.reservation.id,
        paymentLinkSent: result.smsSent,
        startsAt: result.reservation.startsAt,
        resourceName: result.reservation.resourceName,
        durationMinutes: result.reservation.durationMinutes,
      });
    }

    const options = await getKioskExtensionOptions(phone, durationMinutes);
    return NextResponse.json({
      ok: true,
      phone: options.phone,
      guestName: options.guestName,
      durationMinutes: options.durationMinutes,
      startsAt: options.startsAt,
      startsAtLabel: options.startsAtLabel,
      rooms: options.rooms,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Could not add karaoke time";
    const status = message.includes("schedule is unavailable")
      ? 503
      : message.includes("no longer")
        ? 409
        : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
