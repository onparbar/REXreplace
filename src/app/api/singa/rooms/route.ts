import { NextRequest, NextResponse } from "next/server";
import { RESOURCES, resourceByCode } from "@/lib/constants";
import { createStaffWalkIn } from "@/lib/booking/staff-walkin";
import { listLiveRoomSessions } from "@/lib/singa/session";

export async function GET(req: NextRequest) {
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
  const body = (await req.json()) as {
    resourceCode?: string;
    durationMinutes?: number;
  };
  const resourceCode = body.resourceCode?.trim();
  const durationMinutes = Number(body.durationMinutes);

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

  if (durationMinutes < 60 || durationMinutes > 480) {
    return NextResponse.json(
      { error: "Duration must be between 60 and 480 minutes" },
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
