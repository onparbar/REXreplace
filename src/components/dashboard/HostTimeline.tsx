"use client";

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
  venueDateTimeToUtc,
} from "@/lib/venue-time";

const DAY_START_HOUR = 12;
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

export function HostTimeline({
  day,
  reservations,
  selectedId,
  onSelect,
}: Props) {
  const dayIso = format(day, "yyyy-MM-dd");
  const anchor = dayAnchor(dayIso);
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
            <div key={resource.code} className="timeline-row">
              <div className="timeline-room-col">
                <span className="room-code">{resource.code}</span>
                <span className="room-name">{resource.name}</span>
                <span
                  className={cn(
                    "room-dot",
                    resource.bookingType === "vip" ? "vip" : "karaoke",
                  )}
                />
              </div>
              <div className="timeline-track">
                {events.map((ev) => {
                  const left = offsetPercent(ev.startsAt, anchor);
                  const width = widthPercent(ev.startsAt, ev.endsAt);
                  const isVip = ev.bookingType === "vip";
                  return (
                    <button
                      key={ev.id}
                      type="button"
                      className={cn(
                        "booking-block",
                        isVip && "vip",
                        selectedId === ev.id && "selected",
                        ev.paymentStatus !== "paid" && "unpaid",
                      )}
                      style={{ left: `${left}%`, width: `${width}%` }}
                      onClick={() => onSelect(ev.id)}
                      title={`${ev.guestName} · ${ev.confirmationCode}`}
                    >
                      <span className="booking-name">{ev.guestName}</span>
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
        Tap a paid booking for check-in, Singa code, and payment details. Grid runs{" "}
        {formatVenueTime(anchor)}–{formatVenueTime(addMinutes(anchor, TOTAL_MINUTES))}.
      </p>
    </div>
  );
}
