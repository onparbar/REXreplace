const PREFIX = "CUSTOMER_MODIFICATION:";
const COMPLETED_PREFIX = "CUSTOMER_MODIFICATION_COMPLETED:";

export type PendingModificationMetadata = {
  replacesReservationId: string;
  previousConfirmationCode: string;
  additionalAmountCents: number;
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
      !Number.isFinite(value.additionalAmountCents)
    ) {
      return null;
    }
    return value as PendingModificationMetadata;
  } catch {
    return null;
  }
}

export function completedModificationNote(replacedReservationId: string): string {
  return `${COMPLETED_PREFIX}${replacedReservationId}`;
}

export function isCompletedModification(
  notes: string | null | undefined,
): boolean {
  return Boolean(notes?.startsWith(COMPLETED_PREFIX));
}
