import { NextRequest, NextResponse } from "next/server";
import {
  guestCheckIn,
  guestCheckInByEmail,
  lookupGuestByEmail,
} from "@/lib/booking/checkin";
import { notifyRoomCode } from "@/lib/booking/fulfill-paid";

export async function POST(req: NextRequest) {
  const body = (await req.json()) as {
    action?: "lookup" | "checkin";
    code?: string;
    email?: string;
    phone?: string;
    reservationId?: string;
  };

  try {
    if (body.action === "lookup") {
      const lookup = await lookupGuestByEmail(body.email ?? "");
      return NextResponse.json({
        ok: true,
        lookup: true,
        email: lookup.email,
        matches: lookup.matches,
        demo: lookup.demo,
      });
    }

    if (body.action === "checkin" || body.reservationId || body.email) {
      if (body.reservationId) {
        const result = await guestCheckInByEmail({
          email: body.email ?? "",
          reservationId: body.reservationId,
        });

        if (!result.alreadyCheckedIn && result.reservation.guestPhone) {
          await notifyRoomCode(
            result.reservation,
            result.sessionCode,
            result.remainingMinutes,
          );
        }

        return NextResponse.json({
          ok: true,
          resourceName: result.reservation.resourceName,
          guestName: result.reservation.guestName,
          sessionCode: result.sessionCode,
          remainingMinutes: result.remainingMinutes,
          endsAt: result.reservation.endsAt,
          alreadyCheckedIn: result.alreadyCheckedIn,
        });
      }

      throw new Error("Choose a booking to check in");
    }

    const result = await guestCheckIn({
      code: body.code ?? "",
      phone: body.phone,
    });

    if (!result.alreadyCheckedIn && result.reservation.guestPhone) {
      await notifyRoomCode(
        result.reservation,
        result.sessionCode,
        result.remainingMinutes,
      );
    }

    return NextResponse.json({
      ok: true,
      resourceName: result.reservation.resourceName,
      guestName: result.reservation.guestName,
      sessionCode: result.sessionCode,
      remainingMinutes: result.remainingMinutes,
      endsAt: result.reservation.endsAt,
      alreadyCheckedIn: result.alreadyCheckedIn,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Check-in failed" },
      { status: 400 },
    );
  }
}
