import type { Reservation } from "@/lib/types/reservation";
import { isPaidBookingNotificationEligible } from "@/lib/email/paid-booking-notification";
import { checkoutAmountFromSyncStatus } from "@/lib/gotab/checkout-state";
import { reservationCheckoutTabUuid } from "@/lib/gotab/match";
import { parsePartyRoomPackage } from "@/lib/party-room-package";
import type { RoomBookingReceipt } from "./room-booking";

export type RoomPaymentProof = {
  tabUuid?: string;
  status?: string;
  total?: number;
  // This list MUST come from GoTab's status: SUCCESS filter, never browser input.
  paymentsList?: Array<{ subtotal?: number; totalAmount?: number; tipAmount?: number }>;
};

export function roomPurchaseCandidate(reservation: Reservation): RoomBookingReceipt | null {
  if (!isPaidBookingNotificationEligible(reservation) || reservation.enteredByEmployeeName ||
    reservation.bookingType !== "karaoke" || !["DI", "GR", "OR", "P", "RR"].includes(reservation.resourceCode) ||
    !["confirmed", "checked_in", "completed"].includes(reservation.status)) return null;
  const total = checkoutAmountFromSyncStatus(reservation.gotabSyncStatus);
  if (!Number.isSafeInteger(total) || total === null || total <= 0) return null;
  const extras = parsePartyRoomPackage(reservation.notes);
  if (reservation.notes?.includes("PARTY_ROOM_PACKAGE:") && !extras) return null;
  const subtotalCents = total - (extras?.totalCents ?? 0);
  if (!Number.isSafeInteger(subtotalCents) || subtotalCents <= 0 || !/^[A-Za-z0-9_-]{1,64}$/.test(reservation.id)) return null;
  return { type: "party_room", status: "confirmed", paymentStatus: "paid", reservationId: reservation.id, subtotalCents };
}

export function verifiedRoomReceipt(reservation: Reservation, proof: RoomPaymentProof | null): RoomBookingReceipt | null {
  const receipt = roomPurchaseCandidate(reservation);
  const expected = checkoutAmountFromSyncStatus(reservation.gotabSyncStatus);
  if (!receipt || !proof || proof.tabUuid !== reservationCheckoutTabUuid(reservation) || proof.status !== "CLOSED" || expected === null || !Number.isSafeInteger(proof.total) || proof.total! < expected) return null;
  let captured = 0;
  for (const payment of proof.paymentsList ?? []) {
    const amount = payment.subtotal ?? ((payment.totalAmount ?? 0) - (payment.tipAmount ?? 0));
    if (!Number.isSafeInteger(amount)) return null;
    captured += amount;
  }
  return captured >= expected ? receipt : null;
}
