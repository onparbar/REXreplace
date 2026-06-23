import { NextRequest, NextResponse } from "next/server";
import { RESOURCES } from "@/lib/constants";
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
