const PENDING_PREFIX = "KIOSK_EXTENSION:";
const COMPLETED_PREFIX = "KIOSK_EXTENSION_COMPLETED:";

export type PendingKioskExtensionMetadata = {
  sourceReservationId: string;
  sourceSessionId: string;
  durationMinutes: number;
  targetSingaExpiresAt?: string;
};

export function encodePendingKioskExtension(
  metadata: PendingKioskExtensionMetadata,
): string {
  return `${PENDING_PREFIX}${JSON.stringify(metadata)}`;
}

export function parsePendingKioskExtension(
  notes: string | null | undefined,
): PendingKioskExtensionMetadata | null {
  if (!notes?.startsWith(PENDING_PREFIX)) return null;

  try {
    const value = JSON.parse(
      notes.slice(PENDING_PREFIX.length),
    ) as Partial<PendingKioskExtensionMetadata>;
    if (
      !value.sourceReservationId ||
      !value.sourceSessionId ||
      !Number.isInteger(value.durationMinutes) ||
      value.durationMinutes! < 60 ||
      // Previously issued checkout links must still be recognizable for reconciliation.
      value.durationMinutes! > 6 * 60 ||
      value.durationMinutes! % 60 !== 0 ||
      (value.targetSingaExpiresAt !== undefined &&
        Number.isNaN(Date.parse(value.targetSingaExpiresAt)))
    ) {
      return null;
    }
    return value as PendingKioskExtensionMetadata;
  } catch {
    return null;
  }
}

export function completedKioskExtensionNote(
  sourceReservationId: string,
): string {
  return `${COMPLETED_PREFIX}${sourceReservationId}`;
}

export function isCompletedKioskExtension(
  notes: string | null | undefined,
): boolean {
  return Boolean(notes?.startsWith(COMPLETED_PREFIX));
}
