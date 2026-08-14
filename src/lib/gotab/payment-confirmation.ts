import type { Reservation } from "@/lib/types/reservation";
import { parsePendingKioskExtension } from "@/lib/reservations/kiosk-extension-metadata";
import { parsePendingModification } from "@/lib/reservations/modification-metadata";

export type PaymentConfirmationKind =
  | "karaoke"
  | "vip"
  | "extension"
  | "reservation-change"
  | "vip-addons";

export function paymentConfirmationKind(
  reservation: Reservation,
): PaymentConfirmationKind {
  if (parsePendingKioskExtension(reservation.notes)) return "extension";
  const modification = parsePendingModification(reservation.notes);
  if (modification?.modificationKind === "vip_addons") return "vip-addons";
  if (modification) return "reservation-change";
  return reservation.bookingType === "vip" ? "vip" : "karaoke";
}

export function validPaymentConfirmationKind(
  value: string | null | undefined,
): value is PaymentConfirmationKind {
  return [
    "karaoke",
    "vip",
    "extension",
    "reservation-change",
    "vip-addons",
  ].includes(value ?? "");
}
