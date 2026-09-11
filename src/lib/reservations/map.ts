import { resourceByCode } from "@/lib/constants";
import { staffEmployeeNameFromNote } from "@/lib/reservations/staff-attribution";
import type {
  PaymentStatus,
  Reservation,
  ReservationStatus,
  SingaSession,
} from "@/lib/types/reservation";

export type ReservationRow = {
  id: string;
  confirmation_code: string;
  resource_code: string;
  booking_type: "karaoke" | "vip";
  guest_name: string;
  guest_email: string | null;
  guest_phone: string | null;
  party_size: number;
  starts_at: string;
  ends_at: string;
  duration_minutes: number;
  price_cents: number;
  payment_status: PaymentStatus;
  status: ReservationStatus;
  notes: string | null;
  entered_by_employee_name?: string | null;
  gotab_reference: string | null;
  reservation_token: string | null;
  gotab_tab_uuid: string | null;
  gotab_deposit_tab_uuid: string | null;
  gotab_last_sync_at: string | null;
  gotab_sync_status: string | null;
  vip_addon?: string | null;
  vip_booking_kind?: string | null;
  created_at: string;
  updated_at: string;
};

export type SingaRow = {
  id: string;
  reservation_id: string;
  session_code: string;
  duration_minutes: number;
  activated_at: string;
  expires_at: string;
  created_at: string;
};

export function rowToReservation(row: ReservationRow): Reservation {
  const resource = resourceByCode(row.resource_code);
  return {
    id: row.id,
    confirmationCode: row.confirmation_code,
    resourceCode: row.resource_code,
    resourceName: resource?.name ?? row.resource_code,
    bookingType: row.booking_type,
    guestName: row.guest_name,
    guestEmail: row.guest_email,
    guestPhone: row.guest_phone,
    partySize: row.party_size,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    durationMinutes: row.duration_minutes,
    priceCents: row.price_cents,
    paymentStatus: row.payment_status,
    status: row.status,
    notes: row.notes,
    enteredByEmployeeName:
      row.entered_by_employee_name ?? staffEmployeeNameFromNote(row.notes),
    gotabReference: row.gotab_reference,
    reservationToken: row.reservation_token ?? row.confirmation_code,
    gotabTabUuid: row.gotab_tab_uuid,
    gotabDepositTabUuid: row.gotab_deposit_tab_uuid,
    gotabLastSyncAt: row.gotab_last_sync_at,
    gotabSyncStatus: row.gotab_sync_status,
    vipAddon: (row.vip_addon as Reservation["vipAddon"]) ?? null,
    vipBookingKind:
      (row.vip_booking_kind as Reservation["vipBookingKind"]) ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function rowToSinga(row: SingaRow): SingaSession {
  return {
    id: row.id,
    reservationId: row.reservation_id,
    sessionCode: row.session_code,
    durationMinutes: row.duration_minutes,
    activatedAt: row.activated_at,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

export function sortReservations(list: Reservation[]): Reservation[] {
  return [...list].sort(
    (a, b) =>
      new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime(),
  );
}
