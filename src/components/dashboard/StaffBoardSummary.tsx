"use client";

import { useEffect, useState } from "react";
import { addMinutes, parseISO } from "date-fns";
import { CircleCheck, Clock, Timer } from "lucide-react";
import { RESOURCES } from "@/lib/constants";
import type { Reservation } from "@/lib/types/reservation";
import { formatVenueTime, todayInVenue } from "@/lib/venue-time";

type Props = {
  dayIso: string;
  reservations: Reservation[];
  roomsInUse: {
    count: number;
    codes: string[];
  };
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
    <section className="staff-board-summary" aria-label="Staff board summary">
      <article className="staff-summary-tile accent-cyan">
        <CircleCheck size={18} aria-hidden />
        <div>
          <span>Reservations</span>
          <strong>{reservations.length}</strong>
          <small>paid blocks</small>
        </div>
      </article>
      <article className="staff-summary-tile accent-coral">
        <Clock size={18} aria-hidden />
        <div>
          <span>Starting next</span>
          <strong>{isToday ? startingSoon.length : "—"}</strong>
          <small>
            {nextReservation
              ? `${formatVenueTime(nextReservation.startsAt)} ${nextReservation.resourceCode}`
              : "no more starts"}
          </small>
        </div>
      </article>
      <article className="staff-summary-tile accent-green">
        <Timer size={18} aria-hidden />
        <div>
          <span>Rooms in use</span>
          <strong>
            {roomsInUse.count}/{karaokeRoomCount}
          </strong>
          <small>{roomsInUse.codes.join(", ") || "all clear"}</small>
        </div>
      </article>
    </section>
  );
}
