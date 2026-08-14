const AMOUNT_MARKER = "|checkout_amount_cents=";

export function checkoutSyncStatus(
  state: string,
  amountCents: number,
): string {
  const amount = Math.max(0, Math.round(amountCents));
  return `${state}${AMOUNT_MARKER}${amount}`;
}

export function checkoutAmountFromSyncStatus(
  status: string | null | undefined,
): number | null {
  const markerIndex = status?.lastIndexOf(AMOUNT_MARKER) ?? -1;
  if (!status || markerIndex < 0) return null;
  const amount = Number(status.slice(markerIndex + AMOUNT_MARKER.length));
  return Number.isInteger(amount) && amount > 0 ? amount : null;
}

export function checkoutStateFromSyncStatus(
  status: string | null | undefined,
): string | null {
  if (!status) return null;
  const markerIndex = status.lastIndexOf(AMOUNT_MARKER);
  return markerIndex < 0 ? status : status.slice(0, markerIndex);
}
