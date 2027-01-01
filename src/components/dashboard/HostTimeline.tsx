"use client";

import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
} from "react";
import {
  addMinutes,
  differenceInMinutes,
  format,
  parseISO,
} from "date-fns";
import { Check, ChevronLeft, ChevronRight, Play, Plus, Users } from "lucide-react";
import type { RoomRow } from "./RoomLiveTimers";
import { CLEANING_BUFFER_MINUTES } from "@/lib/reservations/availability";
import { RESOURCES, type ResourceDef } from "@/lib/constants";
import { formatCountdown } from "@/lib/format";
import { parsePartyRoomPackage } from "@/lib/party-room-package";
import {
  cleaningCountdownSeconds,
  type RoomCleaningAlert,
} from "@/lib/room-cleaning-shared";
import {
  canStaffDragReservation,
  canStaffDropReservationInResource,
  isLiveKaraokeTransfer,
  STAFF_RESCHEDULE_STEP_MINUTES,
} from "@/lib/reservations/staff-reschedule";
import { legacyRexVipSelectionLabel } from "@/lib/reservations/history";
import { vipAddonShortLabel } from "@/lib/vip-addons";
import type { Reservation } from "@/lib/types/reservation";
import { cn } from "@/lib/utils";
import { isStaffEventReservation, scheduleIssues, timelineLanes } from "@/lib/entertainment-schedule/reconcile";
import {
  formatVenueTime,
  operatingDayInVenue,
  todayInVenue,
  venueDateTimeToUtc,
} from "@/lib/venue-time";

const DAY_START_HOUR = 11;
const DEFAULT_END_HOUR = 23;
const LANE_HEIGHT = 68;

function PurchasedBowlingPin({ reservation }: { reservation: Reservation }) {
  if (reservation.bookingType !== "karaoke" || reservation.paymentStatus !== "paid" ||
    !parsePartyRoomPackage(reservation.notes)?.items.some(item => item.code === "bowling-pin")) {
    return null;
  }
  return (
    <svg className="booking-pin" viewBox="0 0 14 24" width="12" height="18"
      role="img" aria-label="Signable bowling pin purchased">
      <title>Signable bowling pin purchased</title>
      <path d="M7 1C4.5 1 3.5 3.4 4.5 6C6.8 12 2 13 2 18Q2 21 4 23H10Q12 21 12 18C12 13 7.2 12 9.5 6C10.5 3.4 9.5 1 7 1Z"
        fill="white" stroke="#16202b" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M4.7 7.2H9.3M4.9 10H9.1" stroke="#d51d35" strokeWidth="1.9" />
    </svg>
  );
}

function RoomAction({ resource, room, today, onOpenRoom, nowMs }: {
  resource: ResourceDef; room?: RoomRow; today: boolean; onOpenRoom?: Props["onOpenRoom"]; nowMs: number;
}) {
  const live = today && resource.bookingType === "karaoke";
  const active = live && room?.active;
  const seconds = active ? Math.max(0, Math.ceil((Date.parse(active.expiresAt) - nowMs) / 1000)) : 0;
  return <button type="button" className={cn("shift-action", active && "running", active && seconds < 600 && "ending")}
    aria-label={`Open ${resource.name} controls`} onClick={() => onOpenRoom?.(resource.code)}>
    {active ? <span><b role="timer">{formatCountdown(seconds)}</b><small>Ends {formatVenueTime(active.expiresAt)}</small></span>
      : live && room ? <><Play size={14} /> Start room</> : "View room"}
    {(!room || active || !live) && <ChevronRight size={16} />}
  </button>;
}

type Props = {
  view?: "agenda" | "timeline";
  rooms?: RoomRow[];
  onOpenRoom?: (code: string) => void;
  day: Date;
  reservations: Reservation[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreateSlot?: (slot: {
    resourceCode: string;
    startsAt: string;
    durationHours: number;
  }) => void;
  onMoveReservation?: (move: TimelineMoveRequest) => void;
  cleaningAlerts?: RoomCleaningAlert[];
  cleaningBusyId?: string | null;
  onRoomCleaned?: (alertId: string) => Promise<void>;
};

export type TimelineMoveRequest = {
  reservationId: string;
  resourceCode: string;
  startsAt: string;
};

type DragPointerState = {
  reservationId: string;
  originX: number;
  originY: number;
  grabOffsetMinutes: number;
  moved: boolean;
};

type DropPreview = TimelineMoveRequest;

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
  view = "timeline", rooms, onOpenRoom,
  day,
  reservations,
  selectedId,
  onSelect,
  onCreateSlot,
  onMoveReservation,
  cleaningAlerts = [],
  cleaningBusyId = null,
  onRoomCleaned,
}: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [hoveredResourceCode, setHoveredResourceCode] = useState<string | null>(
    null,
  );
  const [dropPreview, setDropPreview] = useState<DropPreview | null>(null);
  const dragPointerRef = useRef<DragPointerState | null>(null);
  const dropPreviewRef = useRef<DropPreview | null>(null);
  const suppressClickRef = useRef<string | null>(null);
  const dayIso = format(day, "yyyy-MM-dd");
  const anchor = dayAnchor(dayIso);
  const defaultEnd = venueDateTimeToUtc(dayIso, DEFAULT_END_HOUR);
  const expanded = reservations.some(
    (reservation) =>
      operatingDayInVenue(reservation.startsAt) === dayIso &&
      parseISO(reservation.endsAt) > defaultEnd,
  );
  const endHour = expanded || [5, 6].includes(day.getDay()) ? 25 : DEFAULT_END_HOUR;
  const totalMinutes = (endHour - DAY_START_HOUR) * 60;
  const today = todayInVenue() === dayIso;
  const roomByCode = new Map(rooms?.map(room => [room.resourceCode, room]));
  const hasTimer = rooms?.some(room => room.active);
  const now = new Date(nowMs);
  const showNow =
    todayInVenue() === dayIso && isInsideBoard(now, anchor, totalMinutes);
  const nowLeft = showNow
    ? offsetPercent(now.toISOString(), anchor, totalMinutes)
    : null;

  useEffect(() => {
    const timer = window.setInterval(
      () => setNowMs(Date.now()),
      cleaningAlerts.length > 0 || hasTimer ? 1_000 : 60_000,
    );
    return () => window.clearInterval(timer);
  }, [cleaningAlerts.length, hasTimer]);

  // Never fight a drag or manual scroll during a background refresh.
  useEffect(() => {
    const el = scroller.current;
    if (!el || view !== "timeline") return;
    const focus = el.querySelector<HTMLElement>(".booking-block.selected") ??
      el.querySelector<HTMLElement>(".timeline-now-line");
    el.scrollLeft = focus ? Math.max(0, focus.offsetLeft - el.clientWidth * 0.2) : 0;
  }, [dayIso, view, selectedId]);

  const cleaningByResource = new Map(
    cleaningAlerts.map((alert) => [alert.resourceCode, alert]),
  );
  const cleaningResourceCodes = new Set(cleaningByResource.keys());

  const draggingReservation = draggingId
    ? (reservations.find((reservation) => reservation.id === draggingId) ?? null)
    : null;

  function resetDrag() {
    dragPointerRef.current = null;
    dropPreviewRef.current = null;
    setDraggingId(null);
    setHoveredResourceCode(null);
    setDropPreview(null);
  }

  function beginReservationDrag(
    event: PointerEvent<HTMLButtonElement>,
    reservation: Reservation,
  ) {
    if (
      !onMoveReservation ||
      event.button !== 0 ||
      !event.isPrimary ||
      cleaningResourceCodes.has(reservation.resourceCode) ||
      !canStaffDragReservation(reservation, now)
    ) {
      return;
    }

    const track = event.currentTarget.closest<HTMLElement>(".timeline-track");
    if (!track) return;
    const trackRect = track.getBoundingClientRect();
    const blockRect = event.currentTarget.getBoundingClientRect();
    if (trackRect.width <= 0) return;

    dragPointerRef.current = {
      reservationId: reservation.id,
      originX: event.clientX,
      originY: event.clientY,
      grabOffsetMinutes: Math.max(
        0,
        ((event.clientX - blockRect.left) / trackRect.width) * totalMinutes,
      ),
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function updateReservationDrag(event: PointerEvent<HTMLButtonElement>) {
    const drag = dragPointerRef.current;
    if (!drag || !onMoveReservation) return;

    const distance = Math.hypot(
      event.clientX - drag.originX,
      event.clientY - drag.originY,
    );
    if (!drag.moved && distance < 6) return;
    if (!drag.moved) {
      drag.moved = true;
      setDraggingId(drag.reservationId);
    }
    event.preventDefault();

    const reservation = reservations.find((row) => row.id === drag.reservationId);
    const element = document.elementFromPoint(event.clientX, event.clientY);
    const track = element?.closest<HTMLElement>(".timeline-track") ?? null;
    const targetResourceCode = track?.dataset.resourceCode ?? null;
    setHoveredResourceCode(targetResourceCode);

    if (
      !reservation ||
      !track ||
      !targetResourceCode ||
      cleaningResourceCodes.has(targetResourceCode) ||
      !canStaffDropReservationInResource(reservation, targetResourceCode)
    ) {
      dropPreviewRef.current = null;
      setDropPreview(null);
      return;
    }

    const trackRect = track.getBoundingClientRect();
    if (trackRect.width <= 0) return;
    const rawMinutes =
      ((event.clientX - trackRect.left) / trackRect.width) * totalMinutes -
      drag.grabOffsetMinutes;
    const maxStartMinutes = Math.max(
      0,
      Math.floor(
        (totalMinutes - reservation.durationMinutes) /
          STAFF_RESCHEDULE_STEP_MINUTES,
      ) * STAFF_RESCHEDULE_STEP_MINUTES,
    );
    const snappedMinutes = Math.round(
      rawMinutes / STAFF_RESCHEDULE_STEP_MINUTES,
    ) * STAFF_RESCHEDULE_STEP_MINUTES;
    const startsAt = isLiveKaraokeTransfer(reservation, new Date()) ? reservation.startsAt : addMinutes(
      anchor,
      Math.max(0, Math.min(maxStartMinutes, snappedMinutes)),
    ).toISOString();
    const preview = {
      reservationId: reservation.id,
      resourceCode: targetResourceCode,
      startsAt,
    };
    dropPreviewRef.current = preview;
    setDropPreview(preview);
  }

  function finishReservationDrag(event: PointerEvent<HTMLButtonElement>) {
    const drag = dragPointerRef.current;
    if (!drag) return;

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (drag.moved) {
      event.preventDefault();
      event.stopPropagation();
      suppressClickRef.current = drag.reservationId;
      const preview = dropPreviewRef.current;
      const reservation = reservations.find(
        (row) => row.id === drag.reservationId,
      );
      if (
        preview &&
        reservation &&
        (preview.resourceCode !== reservation.resourceCode ||
          preview.startsAt !== reservation.startsAt)
      ) {
        onMoveReservation?.(preview);
      }
      window.setTimeout(() => {
        if (suppressClickRef.current === drag.reservationId) {
          suppressClickRef.current = null;
        }
      }, 0);
    }
    resetDrag();
  }

  const timeLabels: Date[] = [];
  for (let minute = 0; minute <= totalMinutes; minute += 60) {
    timeLabels.push(addMinutes(anchor, minute));
  }

  function createSlotFromClick(
    event: MouseEvent<HTMLDivElement>,
    resourceCode: string,
  ) {
    if (!onCreateSlot || cleaningResourceCodes.has(resourceCode)) return;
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
  const conflictIds = new Set(scheduleIssues(reservations).flatMap((issue) => [issue.first.id, issue.second.id]));
  for (const r of RESOURCES) byResource.set(r.code, []);
  for (const res of reservations) {
    if (operatingDayInVenue(res.startsAt) !== dayIso) continue;
    const list = byResource.get(res.resourceCode) ?? [];
    list.push(res);
    byResource.set(res.resourceCode, list);
  }

  function createAgendaSlot(resourceCode: string) {
    if (!onCreateSlot || cleaningResourceCodes.has(resourceCode)) return;
    const startsAt = todayInVenue() === dayIso && now > anchor
      ? addMinutes(now, STAFF_RESCHEDULE_STEP_MINUTES - (now.getMinutes() % STAFF_RESCHEDULE_STEP_MINUTES))
      : new Date(anchor);
    startsAt.setSeconds(0, 0);
    onCreateSlot({ resourceCode, startsAt: startsAt.toISOString(), durationHours: 1 });
  }

  return (
    <>
    {view === "agenda" ? <section className="staff-mobile-agenda" aria-label="Room agenda">
      {RESOURCES.map((resource) => {
        const events = [...(byResource.get(resource.code) ?? [])].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
        const cleaning = cleaningByResource.get(resource.code);
        const seconds = cleaning ? cleaningCountdownSeconds(cleaning, nowMs) : 0;
        return (
          <section key={resource.code} data-room={resource.code} className={cn("staff-agenda-room", cleaning && "needs-cleaning")}>
            <header>
              <button type="button" className="shift-label" onClick={() => onOpenRoom?.(resource.code)}><i /><span><b>{resource.name}</b><small>{events.length ? `${events.length} booked` : "Open"}</small></span></button>
              {!cleaning && <RoomAction resource={resource} room={roomByCode.get(resource.code)} today={today} nowMs={nowMs} onOpenRoom={onOpenRoom} />}
              {onCreateSlot && (
                <button type="button" className="icon-btn"
                  aria-label={`Create block for ${resource.name}`}
                  title={`Create block for ${resource.name}`}
                  disabled={Boolean(cleaning)}
                  onClick={() => createAgendaSlot(resource.code)}>
                  <Plus size={18} />
                </button>
              )}
            </header>
            {cleaning && <div className="staff-agenda-cleaning" role="alert">
              <strong>{cleaning.guestReadyAt ? "Guest waiting - needs cleaning" : "Room needs cleaning"}</strong>
              <span>{formatCountdown(Math.abs(seconds))} {seconds <= 0 ? "overdue" : "remaining"}</span>
              <button type="button" className="btn secondary" disabled={cleaningBusyId !== null} onClick={() => void onRoomCleaned?.(cleaning.id)}>{cleaningBusyId === cleaning.id ? "Saving..." : "Room cleaned"}</button>
            </div>}
            {events.map((event) => {
              const external = event.id.startsWith("tripleseat-") || event.id.startsWith("live-singa-");
              const ended = parseISO(event.endsAt) <= now;
              const live = event.status === "checked_in" && parseISO(event.startsAt) <= now && !ended;
              const status = external
                ? event.id.startsWith("tripleseat-") ? "EventHost" : "Singa"
                : live ? "Live" : ended ? "Ended" : isStaffEventReservation(event) ? "Event booking" : "Paid";
              return (
                <button key={event.id} type="button"
                  className={cn("staff-agenda-booking", `room-${resource.code.toLowerCase()}`, selectedId === event.id && "selected", ended && "ended")}
                  disabled={external && !onOpenRoom} onClick={() => external ? onOpenRoom?.(resource.code) : onSelect(event.id)}>
                  <span className="staff-agenda-time">
                    {formatVenueTime(event.startsAt)}
                    <small>{formatVenueTime(event.endsAt)}</small>
                  </span>
                  <span className="staff-agenda-person">
                    <strong><PurchasedBowlingPin reservation={event} />{event.guestName}</strong>
                    <small>
                      {status}
                      {event.vipAddon ? ` · ${legacyRexVipSelectionLabel(event) ?? vipAddonShortLabel(event.vipAddon)}` : ""}
                    </small>
                  </span>
                </button>
              );
            })}
          </section>
        );
      })}
    </section> : <div
      ref={scroller} className="timeline-wrap"
      style={{ "--shift-hours": totalMinutes / 60, "--lane": `${LANE_HEIGHT}px` } as CSSProperties}
    >
      <div className="timeline-header">
        <div className="shift-space">Space
          <button type="button" title="Earlier hours" aria-label="Earlier hours" onClick={() => scroller.current?.scrollBy({left: -350, behavior:"smooth"})}><ChevronLeft size={16}/></button>
        </div>
        <div className="timeline-hours">
          {nowLeft !== null && (
            <span
              className="timeline-now-line timeline-now-line-header" data-time={formatVenueTime(now)}
              style={{ left: `${nowLeft}%` }}
            />
          )}
          {timeLabels.map((time, index) => showNow && Math.abs(differenceInMinutes(time, now)) < 34 ? null : (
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
              {formatVenueTime(time).replace(":00", "")}
            </span>
          ))}
        </div>
        <div className="shift-tools">
          <button type="button" title="Later hours" aria-label="Later hours" onClick={() => scroller.current?.scrollBy({left: 350, behavior:"smooth"})}><ChevronRight size={16}/></button>
          Room controls
        </div>
      </div>

      <div className="timeline-body">
        {RESOURCES.map((resource) => {
          const events = byResource.get(resource.code) ?? [];
          const { lanes, count: laneCount } = timelineLanes(events);
          const cleaningAlert = cleaningByResource.get(resource.code) ?? null;
          const cleaningSeconds = cleaningAlert
            ? cleaningCountdownSeconds(cleaningAlert, nowMs)
            : 0;
          const cleaningTimer = formatCountdown(Math.abs(cleaningSeconds));
          const room = roomByCode.get(resource.code);
          const live = today && room?.active;
          const status = cleaningAlert ? (cleaningAlert.guestReadyAt ? "Guest waiting" : "Needs cleaning")
            : live ? (Date.parse(live.expiresAt) - nowMs < 600_000 ? "Ending soon" : "In use")
            : today && room ? "Standby" : events.length ? `${events.length} booked` : "Open";
          return (
            <div
              key={resource.code} data-room={resource.code}
              className={cn(
                "timeline-row",
                events.length > 0 && "has-events",
                cleaningAlert && "needs-cleaning",
                cleaningAlert?.guestReadyAt && "guest-ready",
              )}
            >
              <button type="button" className="shift-space shift-label" onClick={() => onOpenRoom?.(resource.code)}>
                <i /><span><b>{resource.name}</b><small>{status}</small></span>
              </button>
              <div
                className={cn(
                  "timeline-track",
                  onCreateSlot && !cleaningAlert && "clickable",
                  draggingReservation &&
                    !cleaningAlert &&
                    canStaffDropReservationInResource(
                      draggingReservation,
                      resource.code,
                    ) &&
                    "drop-eligible",
                  draggingReservation &&
                    (Boolean(cleaningAlert) ||
                      !canStaffDropReservationInResource(
                        draggingReservation,
                        resource.code,
                      )) &&
                    "drop-locked",
                  hoveredResourceCode === resource.code &&
                    dropPreview?.resourceCode === resource.code &&
                    "drop-target",
                )}
                data-resource-code={resource.code}
                style={{ height: `${laneCount * LANE_HEIGHT}px` }}
                title={
                  cleaningAlert
                    ? `${resource.name} is locked until staff confirms it is clean`
                    : `Click an open hour to add a paid booking for ${resource.name}`
                }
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
                  const isStaffEvent = isStaffEventReservation(ev);
                  const starts = parseISO(ev.startsAt);
                  const ends = parseISO(ev.endsAt);
                  const minsUntilStart = differenceInMinutes(starts, now);
                  const isCurrentlyLive =
                    ev.status === "checked_in" && starts <= now && ends > now;
                  const isEnded = ends <= now;
                  const canDrag =
                    Boolean(onMoveReservation) &&
                    !cleaningResourceCodes.has(ev.resourceCode) &&
                    canStaffDragReservation(ev, now);
                  const status =
                    isExternalLive
                      ? "Singa"
                      : isExternalSchedule
                        ? "EventHost"
                      : isStaffEvent
                        ? "Staff event"
                      : isCurrentlyLive
                      ? "Live"
                      : isEnded
                        ? "Ended"
                      : minsUntilStart >= 0 && minsUntilStart <= 60
                        ? "Soon"
                        : "Paid";
                  const laneTop = (lanes.get(ev.id) ?? 0) * LANE_HEIGHT;
                  const bufferStart = offsetPercent(ev.endsAt, anchor, totalMinutes);
                  return (
                    <Fragment key={ev.id}>
                    {!isVip && bufferStart < 100 && <span aria-hidden="true" className="shift-hatch shift-buffer" style={{
                      left: `${bufferStart}%`, top: laneTop + 10,
                      width: `${Math.min(100 - bufferStart, CLEANING_BUFFER_MINUTES / totalMinutes * 100)}%`,
                    }} />}
                    <button
                      type="button"
                      className={cn(
                        "booking-block",
                        `room-${ev.resourceCode.toLowerCase()}`,
                        isVip && "vip",
                        isCurrentlyLive && "live",
                        isExternalLive && "external-live",
                        isExternalSchedule && "external-schedule",
                        isStaffEvent && "staff-event",
                        status === "Soon" && "soon",
                        status === "Ended" && "ended",
                        selectedId === ev.id && "selected",
                        canDrag && "movable",
                        conflictIds.has(ev.id) && "schedule-conflict",
                        draggingId === ev.id && "dragging",
                      )}
                      style={{ left: `${left}%`, width: `${Math.min(100 - left, width)}%`, top: laneTop + 7 }}
                      disabled={(isExternalLive || isExternalSchedule) && !onOpenRoom}
                      onClick={(event) => {
                        event.stopPropagation();
                        if (suppressClickRef.current === ev.id) {
                          suppressClickRef.current = null;
                          return;
                        }
                        if (isExternalLive || isExternalSchedule) onOpenRoom?.(resource.code);
                        else onSelect(ev.id);
                      }}
                      onPointerDown={(event) =>
                        beginReservationDrag(event, ev)
                      }
                      onPointerMove={updateReservationDrag}
                      onPointerUp={finishReservationDrag}
                      onPointerCancel={() => resetDrag()}
                      aria-grabbed={draggingId === ev.id}
                      title={`${ev.guestName} - ${formatVenueTime(ev.startsAt)}-${formatVenueTime(ev.endsAt)}${isExternalSchedule ? " - Tripleseat / Event Host" : ` - ${ev.confirmationCode}`}${canDrag ? " - drag to reschedule" : ""}`}
                    >
                      <span className="booking-main-line">
                        <span className="booking-name"><PurchasedBowlingPin reservation={ev} />{ev.guestName}</span>
                        <span className="booking-status">{status}</span>
                      </span>
                      <span className="booking-time">
                        {formatVenueTime(ev.startsAt).replace(/ [AP]M$/, "")} - {formatVenueTime(ev.endsAt).replace(/ [AP]M$/, "")}
                      </span>
                      {isVip && ev.vipAddon && (
                        <span className="booking-addon">
                          {legacyRexVipSelectionLabel(ev) ??
                            vipAddonShortLabel(ev.vipAddon)}
                        </span>
                      )}
                      <span className="booking-meta">
                        <Users size={12} aria-hidden />
                        {ev.partySize}
                      </span>
                    </button>
                    </Fragment>
                  );
                })}
                {draggingReservation &&
                  dropPreview?.resourceCode === resource.code && (
                    <div
                      className={cn(
                        "booking-block",
                        "drag-preview",
                        `room-${resource.code.toLowerCase()}`,
                        draggingReservation.bookingType === "vip" && "vip",
                      )}
                      style={{
                        left: `${offsetPercent(
                          dropPreview.startsAt,
                          anchor,
                          totalMinutes,
                        )}%`,
                        width: `${widthPercent(
                          dropPreview.startsAt,
                          addMinutes(
                            parseISO(dropPreview.startsAt),
                            draggingReservation.durationMinutes,
                          ).toISOString(),
                          totalMinutes,
                        )}%`,
                      }}
                      aria-hidden
                    >
                      <span className="booking-main-line">
                        <span className="booking-name">
                          <PurchasedBowlingPin reservation={draggingReservation} />
                          {draggingReservation.guestName}
                        </span>
                        <span className="booking-status">Move</span>
                      </span>
                      <span className="booking-time">
                        {formatVenueTime(dropPreview.startsAt)}-
                        {formatVenueTime(
                          addMinutes(
                            parseISO(dropPreview.startsAt),
                            draggingReservation.durationMinutes,
                          ),
                        )}
                      </span>
                    </div>
                  )}
              </div>
              <div className="shift-tools">
                {cleaningAlert ? <>
                  <small role="timer">{cleaningTimer} {cleaningSeconds <= 0 ? "overdue" : "remaining"}</small>
                  <button className="shift-clean" type="button" disabled={cleaningBusyId !== null}
                    onClick={() => void onRoomCleaned?.(cleaningAlert.id)}>
                    <Check size={15} />{cleaningBusyId === cleaningAlert.id ? "Saving..." : "Room cleaned"}
                  </button>
                </> : <RoomAction resource={resource} room={room} today={today} onOpenRoom={onOpenRoom} nowMs={nowMs} />}
              </div>
            </div>
          );
        })}
      </div>
    </div>}
    </>
  );
}
