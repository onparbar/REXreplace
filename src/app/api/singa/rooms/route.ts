import { NextRequest, NextResponse } from "next/server";
import { RESOURCES, resourceByCode } from "@/lib/constants";
import { createStaffWalkIn } from "@/lib/booking/staff-walkin";
import {
  listLiveRoomSessions,
  stopExternalSingaDeviceSession,
} from "@/lib/singa/session";
import { requireStaffApi } from "@/lib/staff-request";
import { readJsonBody } from "@/lib/http-input";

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

  const maxDurationMinutes = resource.maxHours * 60;
  if (durationMinutes < 5 || durationMinutes > maxDurationMinutes) {
    return NextResponse.json(
      { error: `Duration must be between 5 and ${maxDurationMinutes} minutes` },
      { status: 400 },
    );
  }

  try {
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
    });

    return NextResponse.json(result);
  } catch (e) {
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
