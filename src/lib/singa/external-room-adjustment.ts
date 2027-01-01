import { ROOM_CLEANING_MINUTES } from "@/lib/room-cleaning-shared";
import "server-only";

import { addMinutes } from "date-fns";
import { resourceByCode } from "@/lib/constants";
import { getImportedSchedule } from "@/lib/entertainment-schedule/client";
import { demoListReservations } from "@/lib/reservations/demo-store";
import { overlapsExisting } from "@/lib/reservations/availability";
import { assertKaraokeEndTime } from "@/lib/reservations/venue-hours";
import { fetchReservationsForVenueDay } from "@/lib/supabase/reservation-queries";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { operatingDayInVenue } from "@/lib/venue-time";
import { updateSingaTimerSession } from "./client";
import { resolveSingaDeviceForRoom } from "./session";

export async function adjustExternalRoomTimer(input: {
  resourceCode: string;
  sessionId: string;
  expectedExpiresAt: string;
  adjustMinutes: number;
  managerOverride: boolean;
}) {
  const resource = resourceByCode(input.resourceCode);
  if (!resource || resource.bookingType !== "karaoke") throw new Error("Choose a karaoke room");
  if (!Number.isInteger(input.adjustMinutes) || input.adjustMinutes === 0 || Math.abs(input.adjustMinutes) > 360) {
    throw new Error("Choose between 1 and 360 minutes");
  }
  const device = await resolveSingaDeviceForRoom(input.resourceCode);
  const active = device.session;
  const now = new Date();
  if (!active || active.is_active === false || Date.parse(active.expires_at) <= now.getTime()) {
    throw new Error("No live Singa timer is running for this room");
  }
  if (String(active.id) !== input.sessionId || !Number.isFinite(Date.parse(input.expectedExpiresAt)) ||
      Date.parse(active.expires_at) !== Date.parse(input.expectedExpiresAt)) {
    throw new Error("The live Singa timer changed. Refresh and try again.");
  }
  const end = addMinutes(new Date(active.expires_at), input.adjustMinutes);
  if (end.getTime() < now.getTime() + 5 * 60_000) throw new Error("Cannot adjust below 5 minutes");
  assertKaraokeEndTime(now.toISOString(), end.toISOString());

  if (input.adjustMinutes > 0 && !input.managerOverride) {
    const day = operatingDayInVenue(now.toISOString());
    const local = isSupabaseConfigured() ? await fetchReservationsForVenueDay(day) : demoListReservations(day);
    const imported = await getImportedSchedule(day, day, { requireFresh: true });
    if (overlapsExisting([...local, ...imported.reservations], input.resourceCode, now.toISOString(), end.toISOString())) {
      throw new Error(`Cannot add time because it would overlap another booking or its ${ROOM_CLEANING_MINUTES}-minute reset`);
    }
  }

  // Edit the existing timer only; a portal-started room is not a new paid booking.
  return updateSingaTimerSession(active.id, end.toISOString());
}
