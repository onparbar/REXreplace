export const CUSTOMER_MODIFICATION_LEAD_MINUTES = 24 * 60;

export function customerModificationStartError(
  startsAt: Date,
  now = new Date(),
): string | null {
  const earliestStartAt = new Date(
    now.getTime() + CUSTOMER_MODIFICATION_LEAD_MINUTES * 60_000,
  );
  return startsAt < earliestStartAt
    ? "Reservation changes must be made at least 24 hours before the scheduled start time."
    : null;
}

