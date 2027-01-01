"use client";

import { ROOM_CLEANING_MINUTES } from "@/lib/room-cleaning-shared";
import { useMemo } from "react";
import { isEventHostReservation, isStaffEventReservation, scheduleIssues } from "@/lib/entertainment-schedule/reconcile";
import type { Reservation } from "@/lib/types/reservation";
import { formatVenueTime } from "@/lib/venue-time";

function sourceLabel(row: Reservation): string {
  return isEventHostReservation(row) ? "EventHost" : isStaffEventReservation(row) ? "Staff event" : row.guestName;
}

export function ScheduleSyncNotice({ reservations, health, fetchedAt, onSelect }: {
  reservations: Reservation[];
  health: string | null;
  fetchedAt: string | null;
  onSelect: (id: string) => void;
}) {
  const issues = useMemo(() => scheduleIssues(reservations), [reservations]);
  const conflicts = issues.filter((issue) => issue.kind !== "timing_difference").length;
  const differences = issues.length - conflicts;
  return (
    <div className="staff-schedule-notice">
      {health && <p className={health !== "fresh" ? "schedule-source-warning" : undefined} role="status">
        {health === "fresh" ? "EventHost checked" : health === "stale" ? "EventHost unavailable - last schedule" :
          health === "unconfigured" ? "EventHost not configured" : "EventHost unavailable - event blocks may be missing"}
        {fetchedAt && <> <time dateTime={fetchedAt}>{formatVenueTime(fetchedAt)}</time></>}
      </p>}
      {issues.length > 0 && <details className="staff-schedule-issues" open>
        <summary>
          {conflicts > 0 && `${conflicts} scheduling conflict${conflicts === 1 ? "" : "s"}`}
          {conflicts > 0 && differences > 0 && " · "}
          {differences > 0 && `${differences} staff / EventHost time difference${differences === 1 ? "" : "s"}`}
        </summary>
        <ul>{issues.map(({ first, second, kind }) => {
          const local = isEventHostReservation(first) ? second : first;
          return <li key={`${first.id}|${second.id}`}>
            <span><strong>{first.resourceName}</strong> - {kind === "timing_difference" ? "Time difference" :
              kind === "overlap" ? "Overlap" : `Less than ${ROOM_CLEANING_MINUTES} minutes for cleaning`}: {sourceLabel(first)} {formatVenueTime(first.startsAt)}-{formatVenueTime(first.endsAt)} / {sourceLabel(second)} {formatVenueTime(second.startsAt)}-{formatVenueTime(second.endsAt)}</span>
            {!isEventHostReservation(local) && <button type="button" onClick={() => onSelect(local.id)}>Review</button>}
          </li>;
        })}</ul>
      </details>}
    </div>
  );
}
