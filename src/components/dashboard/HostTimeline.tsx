"use client";

import {
  useEffect,
  useState,
  type CSSProperties,
  type MouseEvent,
} from "react";
import {
  addMinutes,
  differenceInMinutes,
  format,
  parseISO,
} from "date-fns";
import { Monitor, Users } from "lucide-react";
import { RESOURCES } from "@/lib/constants";
import { vipAddonShortLabel } from "@/lib/vip-addons";
import type { Reservation } from "@/lib/types/reservation";
import { cn } from "@/lib/utils";
import {
  formatVenueTime,
  reservationDayInVenue,
  todayInVenue,
  venueDateTimeToUtc,
} from "@/lib/venue-time";

const DAY_START_HOUR = 11;
const DEFAULT_END_HOUR = 23;
const EXPANDED_END_HOUR = 24;
const EXPANDED_END_MINUTE = 30;

type Props = {
  day: Date;
  reservations: Reservation[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreateSlot?: (slot: {
    resourceCode: string;
    startsAt: string;
    durationHours: number;
  }) => void;
};

function dayAnchor(dayIso: string): Date {
  return venueDateTimeToUtc(dayIso, DAY_START_HOUR);
}

function offsetPercent(
  startsAt: string,
  anchor: Date,
  totalMinutes: number,
): number {
  const start = parseISO(startsAt);
  const mins = differenceInMinutes(start, anchor);
  return Math.max(0, Math.min(100, (mins / totalMinutes) * 100));
}

function widthPercent(
  startsAt: string,
  endsAt: string,
  totalMinutes: number,
): number {
  const mins = differenceInMinutes(parseISO(endsAt), parseISO(startsAt));
  return Math.max(2, Math.min(100, (mins / totalMinutes) * 100));
}

function isInsideBoard(
  date: Date,
  anchor: Date,
  totalMinutes: number,
): boolean {
  const end = addMinutes(anchor, totalMinutes);
  return date >= anchor && date <= end;
}

export function HostTimeline({
  day,
  reservations,
  selectedId,
  onSelect,
  onCreateSlot,
}: Props) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const dayIso = format(day, "yyyy-MM-dd");
  const anchor = dayAnchor(dayIso);
  const defaultEnd = venueDateTimeToUtc(dayIso, DEFAULT_END_HOUR);
  const expanded = reservations.some(
    (reservation) =>
      reservationDayInVenue(reservation.startsAt) === dayIso &&
      parseISO(reservation.endsAt) > defaultEnd,
  );
  const endHour = expanded ? EXPANDED_END_HOUR : DEFAULT_END_HOUR;
  const endMinute = expanded ? EXPANDED_END_MINUTE : 0;
  const totalMinutes =
    (endHour - DAY_START_HOUR) * 60 + endMinute;
  const now = new Date(nowMs);
  const showNow =
    todayInVenue() === dayIso && isInsideBoard(now, anchor, totalMinutes);
  const nowLeft = showNow
    ? offsetPercent(now.toISOString(), anchor, totalMinutes)
    : null;

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const timeLabels: Date[] = [];
  for (let h = DAY_START_HOUR; h < endHour; h++) {
    timeLabels.push(venueDateTimeToUtc(dayIso, h));
  }
  timeLabels.push(venueDateTimeToUtc(dayIso, endHour, endMinute));

  function createSlotFromClick(
    event: MouseEvent<HTMLDivElement>,
    resourceCode: string,
  ) {
    if (!onCreateSlot) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest(".booking-block")) return;

    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const x = Math.max(0, Math.min(rect.width, event.clientX - rect.left));
    const clickedMinutes = Math.min(
      totalMinutes - 30,
      Math.floor(((x / rect.width) * totalMinutes) / 60) * 60,
    );

    onCreateSlot({
      resourceCode,
      startsAt: addMinutes(anchor, clickedMinutes).toISOString(),
      durationHours: 1,
    });
  }

  const byResource = new Map<string, Reservation[]>();
  for (const r of RESOURCES) byResource.set(r.code, []);
  for (const res of reservations) {
    if (reservationDayInVenue(res.startsAt) !== dayIso) continue;
    const list = byResource.get(res.resourceCode) ?? [];
    list.push(res);
    byResource.set(res.resourceCode, list);
  }

  return (
    <div
      className="timeline-wrap"
      style={
        { "--timeline-columns": totalMinutes / 15 } as CSSProperties
      }
    >
      <div className="timeline-header">
        <div className="timeline-room-col" />
        <div className="timeline-hours">
          {nowLeft !== null && (
            <span
              className="timeline-now-line timeline-now-line-header"
              style={{ left: `${nowLeft}%` }}
            />
          )}
          {timeLabels.map((time, index) => (
            <span
              key={time.toISOString()}
              className={cn(
                "hour-label",
                index === 0 && "first",
                index === timeLabels.length - 1 && "last",
              )}
              style={{
                left: `${offsetPercent(time.toISOString(), anchor, totalMinutes)}%`,
              }}
            >
              {formatVenueTime(time)}
            </span>
          ))}
        </div>
      </div>

      <div className="timeline-body">
        {RESOURCES.map((resource) => {
          const events = byResource.get(resource.code) ?? [];
          return (
            <div
              key={resource.code}
              className={cn("timeline-row", events.length > 0 && "has-events")}
            >
              <div className="timeline-room-col">
                <div className="room-title-line">
                  <span className="room-code">{resource.code}</span>
                  <span className="room-count">
                    {events.length > 0 ? events.length : "open"}
                  </span>
                </div>
                <span className="room-name">{resource.name}</span>
                <span
                  className={cn(
                    "room-dot",
                    resource.bookingType === "vip" ? "vip" : "karaoke",
                  )}
                />
              </div>
              <div
                className={cn("timeline-track", onCreateSlot && "clickable")}
                data-resource-code={resource.code}
                title={`Click an open hour to add a paid booking for ${resource.name}`}
                onClick={(event) => createSlotFromClick(event, resource.code)}
              >
                {nowLeft !== null && (
                  <span
                    className="timeline-now-line"
                    style={{ left: `${nowLeft}%` }}
                  />
                )}
                {events.map((ev) => {
                  const left = offsetPercent(
                    ev.startsAt,
                    anchor,
                    totalMinutes,
                  );
                  const width = widthPercent(
                    ev.startsAt,
                    ev.endsAt,
                    totalMinutes,
                  );
                  const isVip = ev.bookingType === "vip";
                  const isExternalLive = ev.id.startsWith("live-singa-");
                  const isExternalSchedule = ev.id.startsWith("tripleseat-");
                  const starts = parseISO(ev.startsAt);
                  const ends = parseISO(ev.endsAt);
                  const minsUntilStart = differenceInMinutes(starts, now);
                  const isCurrentlyLive =
                    ev.status === "checked_in" && starts <= now && ends > now;
                  const isEnded = ends <= now;
                  const status =
                    isExternalLive
                      ? "Singa"
                      : isExternalSchedule
                        ? "Event"
                      : isCurrentlyLive
                      ? "Live"
                      : isEnded
                        ? "Ended"
                      : minsUntilStart >= 0 && minsUntilStart <= 60
                        ? "Soon"
                        : "Paid";
                  return (
                    <button
                      key={ev.id}
                      type="button"
                      className={cn(
                        "booking-block",
                        `room-${ev.resourceCode.toLowerCase()}`,
                        isVip && "vip",
                        isCurrentlyLive && "live",
                        isExternalLive && "external-live",
                        isExternalSchedule && "external-schedule",
                        status === "Soon" && "soon",
                        status === "Ended" && "ended",
                        selectedId === ev.id && "selected",
                      )}
                      style={{ left: `${left}%`, width: `${width}%` }}
                      disabled={isExternalLive || isExternalSchedule}
                      onClick={(event) => {
                        event.stopPropagation();
                        onSelect(ev.id);
                      }}
                      title={`${ev.guestName} - ${formatVenueTime(ev.startsAt)}-${formatVenueTime(ev.endsAt)}${isExternalSchedule ? " - Tripleseat / Event Host" : ` - ${ev.confirmationCode}`}`}
                    >
                      <span className="booking-main-line">
                        <span className="booking-name">{ev.guestName}</span>
                        <span className="booking-status">{status}</span>
                      </span>
                      <span className="booking-time">
                        {formatVenueTime(ev.startsAt)}-{formatVenueTime(ev.endsAt)}
                      </span>
                      {isVip && ev.vipAddon && (
                        <span className="booking-addon">
                          {vipAddonShortLabel(ev.vipAddon)}
                        </span>
                      )}
                      <span className="booking-meta">
                        {ev.bookingType === "karaoke" && (
                          <Monitor size={12} aria-hidden />
                        )}
                        <Users size={12} aria-hidden />
                        {ev.partySize}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <p className="timeline-hint">
        Paid board - {formatVenueTime(anchor)}-{formatVenueTime(addMinutes(anchor, totalMinutes))}
      </p>
    </div>
  );
}
