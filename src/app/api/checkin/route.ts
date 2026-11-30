import { NextRequest, NextResponse } from "next/server";
import {
  guestCheckIn,
  guestCheckInByContact,
  lookupGuestByContact,
} from "@/lib/booking/checkin";
import { readyKioskMatches } from "@/lib/booking/checkin-shared";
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

type ContactCheckInResult = Awaited<ReturnType<typeof guestCheckInByContact>>;

function checkInResponse(result: ContactCheckInResult) {
  return {
    resourceName: result.reservation.resourceName,
    guestName: result.reservation.guestName,
    roomStarted: true,
    durationMinutes: result.reservation.durationMinutes,
    remainingMinutes: result.remainingMinutes,
    startsAt: result.reservation.startsAt,
    endsAt: result.reservation.endsAt,
    alreadyCheckedIn: result.alreadyCheckedIn,
  };
}

async function checkInContactReservation(
  contact: string,
  reservationId: string,
  origin: string,
): Promise<ContactCheckInResult> {
  try {
    return await guestCheckInByContact({ contact, reservationId });
  } catch (error) {
    if (!canRetryAfterPaymentRefresh(error)) throw error;
    await refreshPendingGoTabPayments(origin);
    return guestCheckInByContact({ contact, reservationId });
  }
}

async function notifyStartedRooms(results: ContactCheckInResult[]) {
  await Promise.allSettled(
    results
      .filter(
        (result) =>
          !result.alreadyCheckedIn && Boolean(result.reservation.guestPhone),
      )
      .map((result) => notifyRoomStarted(result.reservation)),
  );
}

export async function POST(req: NextRequest) {
  const body = await readJsonBody<{
    action?: "lookup" | "checkin" | "checkin_all";
    code?: string;
    contact?: string;
    email?: string;
    phone?: string;
    reservationId?: string;
  }>(req);
  if (!body) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  // Waiting guests refresh status automatically; those reads must not exhaust room-start attempts.
  const lookup = body.action === "lookup";
  const rate = consumeRateLimit(req, lookup ? "checkin-lookup" : "checkin", lookup ? 60 : 30, 5 * 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many check-in attempts. Please wait and ask staff for help." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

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

    if (body.action === "checkin_all") {
      const contact = body.contact ?? body.phone ?? body.email ?? "";
      let lookup = await lookupGuestByContact(contact);
      if (shouldRefreshPayments(lookup.matches)) {
        await refreshPendingGoTabPayments(req.nextUrl.origin);
        lookup = await lookupGuestByContact(contact);
      }
      const readyMatches = readyKioskMatches(lookup.matches);
      if (readyMatches.length < 2) {
        throw new Error("At least two rooms must be ready to start together");
      }

      const attempts = await Promise.allSettled(
        readyMatches.map((match) =>
          checkInContactReservation(contact, match.id, req.nextUrl.origin),
        ),
      );
      const started: ContactCheckInResult[] = [];
      const failures: { resourceName: string; error: string }[] = [];
      attempts.forEach((attempt, index) => {
        if (attempt.status === "fulfilled") {
          started.push(attempt.value);
          return;
        }
        failures.push({
          resourceName: readyMatches[index].resourceName,
          error:
            attempt.reason instanceof Error
              ? attempt.reason.message
              : "Room could not be started",
        });
      });

      if (!started.length) {
        throw new Error(failures[0]?.error ?? "The rooms could not be started");
      }
      await notifyStartedRooms(started);
      return NextResponse.json({
        ok: true,
        multiple: true,
        results: started.map(checkInResponse),
        failures,
      });
    }

    if (body.action === "checkin" || body.reservationId || body.email) {
      if (body.reservationId) {
        const result = await checkInContactReservation(
          body.contact ?? body.phone ?? body.email ?? "",
          body.reservationId,
          req.nextUrl.origin,
        );

        if (!result.alreadyCheckedIn && result.reservation.guestPhone) {
          await notifyRoomStarted(result.reservation);
        }

        return NextResponse.json({
          ok: true,
          ...checkInResponse(result),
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
      await notifyRoomStarted(result.reservation);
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
