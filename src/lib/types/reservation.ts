export type BookingType = "karaoke" | "vip";

export type VipAddonCode =
  | "drink_card"
  | "mini_golf_tokens"
  | `vip-package:${string}`;

export type VipBookingKind = "online" | "walk_in" | "event";

export type ReservationStatus =
  | "pending_payment"
  | "confirmed"
  | "checked_in"
  | "completed"
  | "cancelled"
  | "no_show";

export type PaymentStatus = "pending" | "paid" | "venue_pending";

export type Reservation = {
  id: string;
  confirmationCode: string;
  resourceCode: string;
  resourceName: string;
  bookingType: BookingType;
  guestName: string;
  guestEmail: string | null;
  guestPhone: string | null;
  partySize: number;
  startsAt: string;
  endsAt: string;
  durationMinutes: number;
  priceCents: number;
  paymentStatus: PaymentStatus;
  status: ReservationStatus;
  notes: string | null;
  /** Demo storage only; production APIs load private notes through staff authentication. */
  staffNotes?: string | null;
  enteredByEmployeeName: string | null;
  gotabReference: string | null;
  reservationToken: string | null;
  gotabTabUuid: string | null;
  gotabDepositTabUuid: string | null;
  gotabLastSyncAt: string | null;
  gotabSyncStatus: string | null;
  vipAddon: VipAddonCode | null;
  vipBookingKind: VipBookingKind | null;
  createdAt: string;
  updatedAt: string;
};

export type SingaSession = {
  id: string;
  reservationId: string;
  sessionCode: string;
  durationMinutes: number;
  activatedAt: string;
  expiresAt: string;
  createdAt: string;
};
