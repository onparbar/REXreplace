"use client";

import { X } from "lucide-react";
import { useRef } from "react";
import { useStaffDetailSheet } from "./useStaffDetailSheet";
import { formatMoney } from "@/lib/format";
import type { RexHistoryReservation } from "@/lib/types/booking-history";
import { formatVenueTime } from "@/lib/venue-time";

export function RexHistoryPanel({ reservation, onClose }: {
  reservation: RexHistoryReservation;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLElement | null>(null);
  const mobileSheet = useStaffDetailSheet(panelRef, true, onClose);
  const archive = reservation.rexArchive;
  const original = archive.sourceRecords[0];
  const money = (cents: number | null) => cents === null ? "Not recorded" : formatMoney(cents);
  return (
    <>
    <div className="staff-detail-scrim" aria-hidden="true" />
    <aside ref={panelRef} className="reservation-panel open rex-history-panel" role={mobileSheet ? "dialog" : undefined} aria-modal={mobileSheet ? true : undefined} aria-label="REX reservation details">
      <div className="panel-header">
        <div>
          <p className="panel-kicker">REX archive - {reservation.resourceName}</p>
          <h2>{reservation.guestName}</h2>
          <p className="panel-code">{reservation.confirmationCode}</p>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close REX details"><X size={20} /></button>
      </div>
      <dl className="detail-grid">
        <dt>Reservation for</dt><dd>{archive.reservationDay} at {formatVenueTime(reservation.startsAt)}</dd>
        <dt>Booked on</dt><dd>{archive.createdDay} at {formatVenueTime(reservation.createdAt)}</dd>
        <dt>Length</dt><dd>{reservation.durationMinutes === null ? "Not recorded by REX" : `${reservation.durationMinutes} min`}</dd>
        <dt>End</dt><dd>{reservation.endsAt ? formatVenueTime(reservation.endsAt) : "Not recorded by REX"}</dd>
        <dt>Guests</dt><dd>{reservation.partySize}</dd>
        <dt>Phone</dt><dd>{reservation.guestPhone ?? "Not recorded"}</dd>
        <dt>Email</dt><dd>{reservation.guestEmail ?? "No confirmed match"}</dd>
        <dt>Payment method</dt><dd>{archive.paymentMethod ?? "Not recorded"}</dd>
        <dt>Paid</dt><dd>{money(archive.totalPaidCents)} (REX reported)</dd>
        <dt>Refunds</dt><dd>{money(archive.refundsCents)}</dd>
        <dt>Balance</dt><dd>{money(archive.balanceDueCents)}</dd>
        <dt>Original status</dt><dd>{archive.sourceStatus}</dd>
        <dt>Package</dt><dd>{original?.["Package Name"] ?? "Not recorded"}</dd>
        <dt>Add-ons</dt><dd>{original?.["Add-On Items"] || "Not recorded"}</dd>
        <dt>Activities</dt><dd>{original?.["Additional Activities"] || "Not recorded"}</dd>
        <dt>Notes</dt><dd>{reservation.notes ?? "None recorded"}</dd>
      </dl>
      <details className="rex-history-original">
        <summary>Original REX details</summary>
        {archive.sourceRecords.map((record, index) => (
          <dl className="detail-grid" key={index}>
            {Object.entries(record).map(([label, value]) => (
              <div key={label} className="rex-history-original-field"><dt>{label}</dt><dd>{value || "-"}</dd></div>
            ))}
          </dl>
        ))}
      </details>
    </aside>
    </>
  );
}
