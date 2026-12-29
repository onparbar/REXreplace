"use client";

import { useEffect, useState } from "react";
import { addMinutes, parseISO } from "date-fns";
import { CLEANING_BUFFER_MINUTES } from "@/lib/reservations/availability";
import { RESOURCES } from "@/lib/constants";
import type { Reservation } from "@/lib/types/reservation";
import { formatVenueTime, todayInVenue } from "@/lib/venue-time";

type Props = {
  dayIso: string;
  reservations: Reservation[];
  roomsInUse: {
    count: number;
    codes: string[];
  } | null;
};

export function StaffBoardSummary({
  dayIso,
  reservations,
  roomsInUse,
}: Props) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const isToday = todayInVenue() === dayIso;
  const now = new Date(nowMs);
  const soon = addMinutes(now, 60);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const startingSoon = isToday
    ? reservations.filter((r) => {
        const start = parseISO(r.startsAt);
        return start > now && start <= soon;
      })
    : [];
  const nextReservation = reservations
    .filter((r) => parseISO(r.startsAt) > now)
    .sort(
      (a, b) =>
        parseISO(a.startsAt).getTime() - parseISO(b.startsAt).getTime(),
    )[0];
  const karaokeRoomCount = RESOURCES.filter(
    (resource) => resource.bookingType === "karaoke",
  ).length;

  return (
    <section className="shift-summary" aria-label="Staff board summary">
      <span><i className="shift-hatch" />{CLEANING_BUFFER_MINUTES} min turnover</span>
      <span><i className="shift-event-key" />Event</span>
      <span><b>{reservations.length}</b> reservations</span>
      {isToday && <span><b>{startingSoon.length}</b> starting within 1h</span>}
      {nextReservation && <span>Next: {nextReservation.resourceCode} at {formatVenueTime(nextReservation.startsAt)}</span>}
      {isToday && roomsInUse && <span title={roomsInUse.codes.join(", ")}><b>{roomsInUse.count}/{karaokeRoomCount}</b> rooms in use</span>}
    </section>
  );
}
