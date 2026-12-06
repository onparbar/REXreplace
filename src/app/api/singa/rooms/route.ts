import { NextRequest, NextResponse } from "next/server";
import { RESOURCES, resourceByCode } from "@/lib/constants";
import { createStaffWalkIn } from "@/lib/booking/staff-walkin";
import {
  listLiveRoomSessions,
  stopExternalSingaDeviceSession,
} from "@/lib/singa/session";
import { requireStaffApi } from "@/lib/staff-request";
import { readJsonBody } from "@/lib/http-input";
import { isValidManagerOverrideCode, readStaffSession, STAFF_AUTH_COOKIE } from "@/lib/staff-auth";
import { consumeRateLimit } from "@/lib/rate-limit";
import { RoomStartBufferConflictError } from "@/lib/booking/room-start-buffer";
import { adjustExternalRoomTimer } from "@/lib/singa/external-room-adjustment";

export async function GET(req: NextRequest) {
  const unauthorized = await requireStaffApi(req);
  if (unauthorized) return unauthorized;
  const day =
    req.nextUrl.searchParams.get("day") ?? new Date().toISOString().slice(0, 10);

  try {
    const active = await listLiveRoomSessions(day);
    const activeByRoom = new Map(active.map((room) => [room.resourceCode, room]));

    const rooms = RESOURCES.filter((r) => r.bookingType === "karaoke").map(
      (resource) => ({
        resourceCode: resource.code,
        resourceName: resource.name,
        active: activeByRoom.get(resource.code) ?? null,
      }),
    );

    return NextResponse.json({ day, rooms });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to load rooms" },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  const unauthorized = await requireStaffApi(req);
  if (unauthorized) return unauthorized;
  const body = await readJsonBody<{
    resourceCode?: string;
    durationMinutes?: number;
    managerCode?: unknown;
    overrideReason?: unknown;
    roomReadyConfirmed?: unknown;
    confirmConflictStart?: unknown;
    reviewedConflictsKey?: unknown;
    eventHostReservationId?: unknown;
  }>(req);
  if (!body) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const resourceCode = body.resourceCode?.trim();
  const durationMinutes = Math.floor(Number(body.durationMinutes));

  if (!resourceCode || !durationMinutes) {
    return NextResponse.json(
      { error: "Room and duration are required" },
      { status: 400 },
    );
  }

  const resource = resourceByCode(resourceCode);
  if (!resource || resource.bookingType !== "karaoke") {
    return NextResponse.json(
      { error: "Choose a karaoke room" },
      { status: 400 },
    );
  }

  const eventHostReservationId = typeof body.eventHostReservationId === "string" ? body.eventHostReservationId.trim() : undefined;
  const maxDurationMinutes = eventHostReservationId ? 360 : resource.maxHours * 60;
  if (durationMinutes < 5 || durationMinutes > maxDurationMinutes) {
    return NextResponse.json(
      { error: `Duration must be between 5 and ${maxDurationMinutes} minutes` },
      { status: 400 },
    );
  }

  try {
    let bufferOverride: { employeeName: string; reason: string; reviewedConflictsKey?: string } | undefined;
    if (body.confirmConflictStart === true) {
      const employee = await readStaffSession(req.cookies.get(STAFF_AUTH_COOKIE)?.value);
      if (!employee) return NextResponse.json({ error: "Sign in with your employee PIN before confirming this start" }, { status: 401 });
      if (body.roomReadyConfirmed !== true || typeof body.reviewedConflictsKey !== "string" || body.reviewedConflictsKey.length > 20_000) {
        return NextResponse.json({ error: "Review the conflicts and confirm the room is ready" }, { status: 400 });
      }
      bufferOverride = { employeeName: employee.name, reason: "Staff confirmed the displayed reservation/reset warnings and room readiness", reviewedConflictsKey: body.reviewedConflictsKey };
    } else if (body.managerCode !== undefined) {
      const rate = consumeRateLimit(req, "room-start-manager-pin", 8, 15 * 60_000);
      if (!rate.allowed) return NextResponse.json({ error: "Too many override attempts. Please wait before trying again." }, { status: 429 });
      if (typeof body.managerCode !== "string" || !isValidManagerOverrideCode(body.managerCode)) {
        return NextResponse.json({ error: "Incorrect manager override code" }, { status: 403 });
      }
      if (typeof body.overrideReason !== "string" || body.overrideReason.trim().length < 5 || body.overrideReason.length > 300 || body.roomReadyConfirmed !== true) {
        return NextResponse.json({ error: "Confirm the room is ready and enter an override reason" }, { status: 400 });
      }
      const employee = await readStaffSession(req.cookies.get(STAFF_AUTH_COOKIE)?.value);
      if (!employee) return NextResponse.json({ error: "Sign in with an employee PIN before overriding the buffer" }, { status: 401 });
      bufferOverride = { employeeName: employee.name, reason: body.overrideReason.trim() };
    }
    const result = await createStaffWalkIn({
      resourceCode,
      guestName: `Room Deck - ${resource.name}`,
      partySize: resource.capacityMin,
      startsAt: new Date().toISOString(),
      durationMinutes,
      markPaid: true,
      payAtVenue: false,
      allowShortDuration: true,
      singaMode: "staff_timer",
      bufferOverride,
      enteredByEmployeeName: bufferOverride?.employeeName,
      eventHostReservationId,
      refuseActiveRoom: true,
    });

    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof RoomStartBufferConflictError) return NextResponse.json({ error: e.message, code: "room_start_buffer_conflict", conflicts: e.conflicts, startsAt: e.startsAt, endsAt: e.endsAt }, { status: 409 });
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Could not start room" },
      { status: 400 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  const unauthorized = await requireStaffApi(req);
  if (unauthorized) return unauthorized;
  const body = await readJsonBody<{
    resourceCode?: string;
    sessionId?: string;
  }>(req);
  if (!body) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const resourceCode = body.resourceCode?.trim();
  const sessionId = body.sessionId?.trim();

  if (!resourceCode || !sessionId) {
    return NextResponse.json(
      { error: "Room and Singa session are required" },
      { status: 400 },
    );
  }

  const resource = resourceByCode(resourceCode);
  if (!resource || resource.bookingType !== "karaoke") {
    return NextResponse.json(
      { error: "Choose a karaoke room" },
      { status: 400 },
    );
  }

  try {
    await stopExternalSingaDeviceSession(resourceCode, sessionId);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Could not turn room off" },
      { status: 400 },
    );
  }
}

export async function PATCH(req: NextRequest) {
  const unauthorized = await requireStaffApi(req);
  if (unauthorized) return unauthorized;
  const body = await readJsonBody<{
    resourceCode?: unknown;
    sessionId?: unknown;
    expectedExpiresAt?: unknown;
    adjustMinutes?: unknown;
    managerCode?: unknown;
  }>(req);
  if (!body || typeof body.resourceCode !== "string" || typeof body.sessionId !== "string" ||
      typeof body.expectedExpiresAt !== "string" || typeof body.adjustMinutes !== "number" ||
      (body.managerCode !== undefined && typeof body.managerCode !== "string")) {
    return NextResponse.json({ error: "Room, timer, and custom minutes are required" }, { status: 400 });
  }
  const managerCode = typeof body.managerCode === "string" ? body.managerCode.trim() : "";
  const managerOverride = Boolean(managerCode) && isValidManagerOverrideCode(managerCode);
  if (managerCode && !managerOverride) {
    return NextResponse.json({ error: "Incorrect manager override code" }, { status: 403 });
  }
  try {
    const session = await adjustExternalRoomTimer({
      resourceCode: body.resourceCode.trim(), sessionId: body.sessionId.trim(),
      expectedExpiresAt: body.expectedExpiresAt, adjustMinutes: body.adjustMinutes, managerOverride,
    });
    return NextResponse.json({ session, staffStarted: true, managerOverride });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not update room timer" }, { status: 400 });
  }
}
