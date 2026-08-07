"use client";

import { useEffect, useState } from "react";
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
const DAY_END_HOUR = 24;
const TOTAL_MINUTES = (DAY_END_HOUR - DAY_START_HOUR) * 60;

type Props = {
  day: Date;
  reservations: Reservation[];
  selectedId: string | null;
  onSelect: (id: string) => void;
};

function dayAnchor(dayIso: string): Date {
  return venueDateTimeToUtc(dayIso, DAY_START_HOUR);
}

function offsetPercent(startsAt: string, anchor: Date): number {
  const start = parseISO(startsAt);
  const mins = differenceInMinutes(start, anchor);
  return Math.max(0, Math.min(100, (mins / TOTAL_MINUTES) * 100));
}

function widthPercent(startsAt: string, endsAt: string): number {
  const mins = differenceInMinutes(parseISO(endsAt), parseISO(startsAt));
  return Math.max(2, Math.min(100, (mins / TOTAL_MINUTES) * 100));
}

function isInsideBoard(date: Date, anchor: Date): boolean {
  const end = addMinutes(anchor, TOTAL_MINUTES);
  return date >= anchor && date <= end;
}

export function HostTimeline({
  day,
  reservations,
  selectedId,
  onSelect,
}: Props) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const dayIso = format(day, "yyyy-MM-dd");
  const anchor = dayAnchor(dayIso);
  const now = new Date(nowMs);
  const showNow = todayInVenue() === dayIso && isInsideBoard(now, anchor);
  const nowLeft = showNow ? offsetPercent(now.toISOString(), anchor) : null;

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const hours: Date[] = [];
  for (let h = DAY_START_HOUR; h < DAY_END_HOUR; h++) {
    hours.push(venueDateTimeToUtc(dayIso, h));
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
    <div className="timeline-wrap">
      <div className="timeline-header">
        <div className="timeline-room-col" />
        <div className="timeline-hours">
          {nowLeft !== null && (
            <span
              className="timeline-now-line timeline-now-line-header"
              style={{ left: `${nowLeft}%` }}
            />
          )}
          {hours.map((h) => (
            <span key={h.toISOString()} className="hour-label">
              {formatVenueTime(h)}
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
              <div className="timeline-track">
                {nowLeft !== null && (
                  <span
                    className="timeline-now-line"
                    style={{ left: `${nowLeft}%` }}
                  />
                )}
                {events.map((ev) => {
                  const left = offsetPercent(ev.startsAt, anchor);
                  const width = widthPercent(ev.startsAt, ev.endsAt);
                  const isVip = ev.bookingType === "vip";
                  const isExternalLive = ev.id.startsWith("live-singa-");
                  const starts = parseISO(ev.startsAt);
                  const minsUntilStart = differenceInMinutes(starts, now);
                  const status =
                    isExternalLive
                      ? "Singa"
                      : ev.status === "checked_in"
                      ? "Live"
                      : minsUntilStart >= 0 && minsUntilStart <= 60
                        ? "Soon"
                        : "Paid";
                  return (
                    <button
                      key={ev.id}
                      type="button"
                      className={cn(
                        "booking-block",
                        isVip && "vip",
                        ev.status === "checked_in" && "live",
                        isExternalLive && "external-live",
                        status === "Soon" && "soon",
                        selectedId === ev.id && "selected",
                      )}
                      style={{ left: `${left}%`, width: `${width}%` }}
                      disabled={isExternalLive}
                      onClick={() => onSelect(ev.id)}
                      title={`${ev.guestName} - ${formatVenueTime(ev.startsAt)}-${formatVenueTime(ev.endsAt)} - ${ev.confirmationCode}`}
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
        Paid board - {formatVenueTime(anchor)}-{formatVenueTime(addMinutes(anchor, TOTAL_MINUTES))}
      </p>
    </div>
  );
}
