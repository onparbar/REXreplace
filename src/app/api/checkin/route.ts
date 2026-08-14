import { NextRequest, NextResponse } from "next/server";
import {
  guestCheckIn,
  guestCheckInByContact,
  lookupGuestByContact,
} from "@/lib/booking/checkin";
import { notifyRoomStarted } from "@/lib/booking/fulfill-paid";
import { syncGoTabPendingPayments } from "@/lib/gotab/sync";
import { readJsonBody } from "@/lib/http-input";
import { consumeRateLimit } from "@/lib/rate-limit";

async function refreshPendingGoTabPayments(origin: string): Promise<void> {
  try {
    await syncGoTabPendingPayments(undefined, origin);
  } catch {
    // Check-in should still work from the current reservation state if GoTab is slow.
  }
}

function shouldRefreshPayments(
  matches: Awaited<ReturnType<typeof lookupGuestByContact>>["matches"],
): boolean {
  return matches.some(
    (match) =>
      match.paymentStatus !== "paid" || match.status === "pending_payment",
  );
}

function canRetryAfterPaymentRefresh(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.message.includes("Payment is not complete") ||
    error.message.includes("not active")
  );
}

export async function POST(req: NextRequest) {
  const rate = consumeRateLimit(req, "checkin", 30, 5 * 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many check-in attempts. Please wait and ask staff for help." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }
  const body = await readJsonBody<{
    action?: "lookup" | "checkin";
    code?: string;
    contact?: string;
    email?: string;
    phone?: string;
    reservationId?: string;
  }>(req);
  if (!body) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

  try {
    if (body.action === "lookup") {
      const contact = body.contact ?? body.phone ?? body.email ?? "";
      let lookup = await lookupGuestByContact(contact);
      if (shouldRefreshPayments(lookup.matches)) {
        await refreshPendingGoTabPayments(req.nextUrl.origin);
        lookup = await lookupGuestByContact(contact);
      }
      return NextResponse.json({
        ok: true,
        lookup: true,
        contact: lookup.contact,
        matches: lookup.matches,
        demo: lookup.demo,
      });
    }

    if (body.action === "checkin" || body.reservationId || body.email) {
      if (body.reservationId) {
        let result: Awaited<ReturnType<typeof guestCheckInByContact>>;
        try {
          result = await guestCheckInByContact({
            contact: body.contact ?? body.phone ?? body.email ?? "",
            reservationId: body.reservationId,
          });
        } catch (e) {
          if (!canRetryAfterPaymentRefresh(e)) throw e;
          await refreshPendingGoTabPayments(req.nextUrl.origin);
          result = await guestCheckInByContact({
            contact: body.contact ?? body.phone ?? body.email ?? "",
            reservationId: body.reservationId,
          });
        }

        if (!result.alreadyCheckedIn && result.reservation.guestPhone) {
          await notifyRoomStarted(
            result.reservation,
            result.remainingMinutes,
          );
        }

        return NextResponse.json({
          ok: true,
          resourceName: result.reservation.resourceName,
          guestName: result.reservation.guestName,
          roomStarted: true,
          durationMinutes: result.reservation.durationMinutes,
          remainingMinutes: result.remainingMinutes,
          startsAt: result.reservation.startsAt,
          endsAt: result.reservation.endsAt,
          alreadyCheckedIn: result.alreadyCheckedIn,
        });
      }

      throw new Error("Choose a booking to check in");
    }

    let result: Awaited<ReturnType<typeof guestCheckIn>>;
    try {
      result = await guestCheckIn({
        code: body.code ?? "",
        phone: body.phone,
      });
    } catch (e) {
      if (!canRetryAfterPaymentRefresh(e)) throw e;
      await refreshPendingGoTabPayments(req.nextUrl.origin);
      result = await guestCheckIn({
        code: body.code ?? "",
        phone: body.phone,
      });
    }

    if (!result.alreadyCheckedIn && result.reservation.guestPhone) {
      await notifyRoomStarted(
        result.reservation,
        result.remainingMinutes,
      );
    }

    return NextResponse.json({
      ok: true,
      resourceName: result.reservation.resourceName,
      guestName: result.reservation.guestName,
      roomStarted: true,
      durationMinutes: result.reservation.durationMinutes,
      remainingMinutes: result.remainingMinutes,
      startsAt: result.reservation.startsAt,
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
