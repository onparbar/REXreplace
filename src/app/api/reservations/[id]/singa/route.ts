import { ROOM_CLEANING_MINUTES } from "@/lib/room-cleaning-shared";
import { NextRequest, NextResponse } from "next/server";
import { addMinutes, differenceInMinutes, parseISO } from "date-fns";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  canStartSingaAt,
  SINGA_EARLY_CHECKIN_MINUTES,
  singaRemainingMinutes,
} from "@/lib/reservations/codes";
import { intervalFitsVenueHours, overlapsExisting } from "@/lib/reservations/availability";
import { getImportedSchedule, mergeImportedReservations } from "@/lib/entertainment-schedule/client";
import {
  demoGetReservation,
  demoListReservations,
  demoListSinga,
  demoUpdateReservation,
} from "@/lib/reservations/demo-store";
import { rowToReservation, rowToSinga, type ReservationRow, type SingaRow } from "@/lib/reservations/map";
import { venueDayQueryBounds } from "@/lib/supabase/reservation-queries";
import {
  adjustStaffSingaSession,
  adjustSingaSession,
  checkInWithSinga,
  endSingaSession,
  isStaffControlledSingaSession,
} from "@/lib/singa/session";
import { isSessionLive } from "@/lib/singa/session-utils";
import type { Reservation } from "@/lib/types/reservation";
import { operatingDayInVenue } from "@/lib/venue-time";
import { isValidManagerOverrideCode, readStaffSession, STAFF_AUTH_COOKIE } from "@/lib/staff-auth";
import { startStaffReservationEarly } from "@/lib/booking/staff-early-start";
import { RoomStartBufferConflictError } from "@/lib/booking/room-start-buffer";
import { requireStaffApi } from "@/lib/staff-request";
import { readJsonBody } from "@/lib/http-input";
import { assertKaraokeEndTime } from "@/lib/reservations/venue-hours";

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

async function ensureReservationCanEndAt(
  reservation: Reservation,
  endsAt: string,
  demo: boolean,
  managerOverride = false,
) {
  if (parseISO(endsAt) <= parseISO(reservation.endsAt)) return;
  assertKaraokeEndTime(reservation.startsAt, endsAt);
  if (managerOverride) return;

  const dayIso = operatingDayInVenue(reservation.startsAt);
  if (!intervalFitsVenueHours(dayIso, reservation.startsAt, endsAt)) {
    throw new Error("The extra time must fit within venue hours");
  }
  const { start, end } = venueDayQueryBounds(dayIso);
  let existing: Reservation[];

  if (demo) {
    existing = demoListReservations(dayIso);
  } else {
    const { data, error } = await createAdminClient()
      .from("reservations")
      .select("*")
      .eq("resource_code", reservation.resourceCode)
      .gte("starts_at", start)
      .lte("starts_at", end);

    if (error) throw new Error(error.message);
    existing = (data ?? []).map((row) =>
      rowToReservation(row as ReservationRow),
    );
  }

  const imported = await getImportedSchedule(dayIso, dayIso, { requireFresh: true });
  existing = mergeImportedReservations(existing, imported.reservations);
  if (
    overlapsExisting(
      existing,
      reservation.resourceCode,
      reservation.startsAt,
      endsAt,
      reservation.id,
    )
  ) {
    throw new Error(
      `Cannot add time because it would overlap another booking or its ${ROOM_CLEANING_MINUTES}-minute reset`,
    );
  }
}

async function extendReservationEnd(
  reservation: Reservation,
  endsAt: string,
  demo: boolean,
) {
  if (parseISO(endsAt) <= parseISO(reservation.endsAt)) return reservation;

  const durationMinutes = differenceInMinutes(
    parseISO(endsAt),
    parseISO(reservation.startsAt),
  );

  if (demo) {
    return (
      demoUpdateReservation(reservation.id, {
        endsAt,
        durationMinutes,
      }) ?? reservation
    );
  }

  const { data, error } = await createAdminClient()
    .from("reservations")
    .update({
      ends_at: endsAt,
      duration_minutes: durationMinutes,
    })
    .eq("id", reservation.id)
    .select("*")
    .single();

  if (error) throw new Error(error.message);
  return rowToReservation(data as ReservationRow);
}

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const unauthorized = await requireStaffApi(req);
  if (unauthorized) return unauthorized;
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
  const unauthorized = await requireStaffApi(req);
  if (unauthorized) return unauthorized;
  const { id } = await ctx.params;
  const body = await readJsonBody<{
    startReservedRoom?: boolean;
    startEarly?: boolean;
    expectedUpdatedAt?: string;
    confirmConflictStart?: unknown;
    reviewedConflictsKey?: unknown;
    roomReadyConfirmed?: unknown;
  }>(req);
  if (!body) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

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

  if (body.startEarly === true) {
    const employee = await readStaffSession(req.cookies.get(STAFF_AUTH_COOKIE)?.value);
    if (!employee) return NextResponse.json({ error: "Employee sign-in required" }, { status: 401 });
    if (body.startReservedRoom || typeof body.expectedUpdatedAt !== "string") {
      return NextResponse.json({ error: "Refresh the booking before starting it early" }, { status: 400 });
    }
    if (body.confirmConflictStart === true && (body.roomReadyConfirmed !== true || typeof body.reviewedConflictsKey !== "string" || body.reviewedConflictsKey.length > 20_000)) {
      return NextResponse.json({ error: "Review the early-start warning and confirm the room is ready" }, { status: 400 });
    }
    try {
      const approval = body.confirmConflictStart === true
        ? { reviewedConflictsKey: body.reviewedConflictsKey as string, roomReadyConfirmed: true as const }
        : undefined;
      const reservation = await startStaffReservationEarly(loaded.reservation, body.expectedUpdatedAt, employee.name, approval);
      return NextResponse.json({ reservation, remainingMinutes: reservation.durationMinutes, earlyStart: true, demo: false });
    } catch (error) {
      if (error instanceof RoomStartBufferConflictError) {
        return NextResponse.json({ error: error.message, code: "room_start_buffer_conflict", conflicts: error.conflicts,
          startsAt: error.startsAt, endsAt: error.endsAt, expectedUpdatedAt: loaded.reservation.updatedAt }, { status: 409 });
      }
      const message = error instanceof Error ? error.message : "Could not start early";
      const reviewChanged = body.expectedUpdatedAt !== loaded.reservation.updatedAt || /booking changed|schedule changed/i.test(message);
      return NextResponse.json({ error: message, ...(reviewChanged ? { code: "early_start_review_changed" } : {}) }, { status: 409 });
    }
  }

  if (!canStartSingaAt(loaded.reservation.startsAt)) {
    return NextResponse.json(
      {
        error: `Room can only be started ${SINGA_EARLY_CHECKIN_MINUTES} minutes before the reservation time`,
      },
      { status: 400 },
    );
  }

  if (body.startReservedRoom) {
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
  return NextResponse.json(
    { error: "startReservedRoom is required" },
    { status: 400 },
  );
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const unauthorized = await requireStaffApi(req);
  if (unauthorized) return unauthorized;
  const { id } = await ctx.params;
  const body = await readJsonBody<{
    sessionId?: string;
    adjustMinutes?: number;
    endSession?: boolean;
    managerCode?: string;
  }>(req);
  if (!body) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

  const loaded = await loadReservation(id);
  if (loaded.error) {
    return NextResponse.json({ error: loaded.error }, { status: 500 });
  }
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

    const staffStarted = isStaffControlledSingaSession(
      loaded.reservation,
      session,
    );
    const hasAdjustMinutes =
      body.adjustMinutes !== undefined && body.adjustMinutes !== null;
    const adjustMinutes = Number(body.adjustMinutes);
    if (
      !hasAdjustMinutes ||
      Number.isNaN(adjustMinutes) ||
      (adjustMinutes === 0 && !staffStarted)
    ) {
      return NextResponse.json(
        { error: "adjustMinutes or endSession required" },
        { status: 400 },
      );
    }

    const proposedEndsAt =
      adjustMinutes > 0
        ? staffStarted
          ? addMinutes(parseISO(session.expiresAt), adjustMinutes).toISOString()
          : addMinutes(
              new Date(),
              Math.max(
                5,
                Math.min(
                  480,
                  singaRemainingMinutes(session.expiresAt) + adjustMinutes,
                ),
              ),
            ).toISOString()
        : null;

    const managerOverrideRequested = Boolean(body.managerCode?.trim());
    const managerOverride = isValidManagerOverrideCode(body.managerCode);

    if (managerOverrideRequested && !managerOverride) {
      return NextResponse.json(
        { error: "Incorrect manager override code" },
        { status: 403 },
      );
    }

    if (adjustMinutes > 0) {
      await ensureReservationCanEndAt(
        loaded.reservation,
        proposedEndsAt!,
        loaded.demo,
        managerOverride,
      );
    }

    const updated = staffStarted
      ? await adjustStaffSingaSession(
          loaded.reservation,
          session,
          adjustMinutes,
          loaded.demo,
        )
      : await adjustSingaSession(
          loaded.reservation,
          session,
          adjustMinutes,
          loaded.demo,
        );
    const reservation =
      adjustMinutes > 0
        ? await extendReservationEnd(
            loaded.reservation,
            updated.expiresAt,
            loaded.demo,
          )
        : loaded.reservation;
    return NextResponse.json({
      session: updated,
      reservation,
      staffStarted,
      managerOverride,
      demo: loaded.demo,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Update failed" },
      { status: 400 },
    );
  }
}
