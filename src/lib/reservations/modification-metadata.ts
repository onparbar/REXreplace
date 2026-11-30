import type { Reservation } from "@/lib/types/reservation";
import { parsePartyRoomPackage, withPartyRoomPackage } from "@/lib/party-room-package";
import {
  hasKioskBookingOrigin,
  KIOSK_BOOKING_ORIGIN_MARKER,
} from "@/lib/reservations/booking-origin";

const PREFIX = "CUSTOMER_MODIFICATION:";
const COMPLETED_PREFIX = "CUSTOMER_MODIFICATION_COMPLETED:";

export type PendingModificationMetadata = {
  replacesReservationId: string;
  previousConfirmationCode: string;
  previousReservationToken?: string;
  previousNotes?: string | null;
  additionalAmountCents: number;
  modificationKind?: "reservation_change" | "vip_addons";
  nextVipAddon?: Reservation["vipAddon"];
  nextTotalCents?: number;
  addedItems?: Array<{
    code: string;
    label: string;
    quantity: number;
    totalCents: number;
  }>;
};

export function encodePendingModification(
  metadata: PendingModificationMetadata,
): string {
  return `${PREFIX}${JSON.stringify(metadata)}`;
}

export function parsePendingModification(
  notes: string | null | undefined,
): PendingModificationMetadata | null {
  if (!notes?.startsWith(PREFIX)) return null;
  try {
    const value = JSON.parse(notes.slice(PREFIX.length)) as Partial<PendingModificationMetadata>;
    if (
      !value.replacesReservationId ||
      !value.previousConfirmationCode ||
      !Number.isFinite(value.additionalAmountCents) ||
      (value.modificationKind === "vip_addons" &&
        (!value.nextVipAddon?.startsWith("vip-package:") ||
          !Number.isInteger(value.nextTotalCents)))
    ) {
      return null;
    }
    return value as PendingModificationMetadata;
  } catch {
    return null;
  }
}

export function completedModificationNote(
  replacedReservationId: string,
  previousNotes?: string | null,
): string {
  const origin = hasKioskBookingOrigin(previousNotes)
    ? `|${KIOSK_BOOKING_ORIGIN_MARKER}`
    : "";
  const note = `${COMPLETED_PREFIX}${replacedReservationId}${origin}`;
  const partyPackage = parsePartyRoomPackage(previousNotes);
  return partyPackage ? withPartyRoomPackage(note, partyPackage)! : note;
}

export function isCompletedModification(
  notes: string | null | undefined,
): boolean {
  return Boolean(notes?.startsWith(COMPLETED_PREFIX));
}
