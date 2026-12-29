"use client";

import { useRef } from "react";
import { ChevronRight, Plus, X } from "lucide-react";
import { parseISO, format } from "date-fns";
import { resourceByCode } from "@/lib/constants";
import { formatTimeRange } from "@/lib/format";
import type { Reservation } from "@/lib/types/reservation";
import { todayInVenue } from "@/lib/venue-time";
import { RoomLiveTimers, type RoomRow } from "./RoomLiveTimers";
import { useStaffDetailSheet } from "./useStaffDetailSheet";

type Props = {
  code: string;
  dayIso: string;
  room?: RoomRow;
  cleaning: boolean;
  reservations: Reservation[];
  onClose: () => void;
  onNewBlock: () => void;
  onSelectReservation: (id: string) => void;
  onUpdated: () => Promise<void>;
};

export function ShiftRoomPanel({
  code, dayIso, room, cleaning, reservations, onClose, onNewBlock, onSelectReservation, onUpdated,
}: Props) {
  const panel = useRef<HTMLElement>(null);
  const resource = resourceByCode(code);
  const live = todayInVenue() === dayIso && resource?.bookingType === "karaoke";
  useStaffDetailSheet(panel, true, onClose);
  return (
    <div className="shift-shade">
      <aside className="shift-room-panel" ref={panel} role="dialog" aria-modal="true" aria-label={resource?.name}>
        <header className="panel-header">
          <div><small>{format(parseISO(dayIso), "EEEE, MMM d")}</small><h2>{resource?.name}</h2></div>
          <button type="button" className="icon-btn" aria-label="Close room controls" onClick={onClose}><X size={20} /></button>
        </header>
        {cleaning && <p className="form-error">Confirm this room is clean on the schedule before adding a block or starting a timer.</p>}
        {live && !cleaning && (room ? (
          <RoomLiveTimers
            dayIso={dayIso}
            room={room}
            reservations={reservations}
            onSelectReservation={onSelectReservation}
            onUpdated={onUpdated}
          />
        ) : <p role="status">Room controls unavailable until the next successful refresh.</p>)}
        <button type="button" className="shift-create" onClick={onNewBlock} disabled={cleaning}>
          <Plus size={16} /> Create block
        </button>
        <h3>Reservations</h3>
        {!reservations.length && <p>No bookings for this date.</p>}
        {reservations.map(row => {
          const imported = row.id.startsWith("tripleseat-");
          return (
            <button type="button" className="shift-reservation" key={row.id} onClick={() => onSelectReservation(row.id)} disabled={imported}>
              <span><b>{row.guestName}</b><small>{formatTimeRange(row.startsAt, row.endsAt)}</small></span>
              {imported ? <small>EventHost</small> : <ChevronRight size={16} />}
            </button>
          );
        })}
      </aside>
    </div>
  );
}
