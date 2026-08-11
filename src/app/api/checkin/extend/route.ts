import { NextRequest, NextResponse } from "next/server";
import {
  createKioskExtensionCheckout,
  getKioskExtensionOptions,
} from "@/lib/booking/kiosk-extension";

export async function POST(req: NextRequest) {
  const body = (await req.json()) as {
    action?: "options" | "checkout";
    phone?: string;
    resourceCode?: string;
    durationMinutes?: number;
  };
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
    return NextResponse.json({ ok: true, ...options });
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
