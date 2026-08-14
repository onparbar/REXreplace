const AMOUNT_MARKER = "|checkout_amount_cents=";
const DEADLINE_MARKER = "|checkout_deadline_ms=";

function markerNumber(
  status: string | null | undefined,
  marker: string,
): number | null {
  const markerIndex = status?.lastIndexOf(marker) ?? -1;
  if (!status || markerIndex < 0) return null;
  const valueStart = markerIndex + marker.length;
  const valueEnd = status.indexOf("|", valueStart);
  const value = Number(
    status.slice(valueStart, valueEnd < 0 ? undefined : valueEnd),
  );
  return Number.isInteger(value) && value > 0 ? value : null;
}

export function checkoutSyncStatus(
  state: string,
  amountCents: number,
  deadlineMs?: number | null,
): string {
  const amount = Math.max(0, Math.round(amountCents));
  const deadline =
    typeof deadlineMs === "number" && Number.isFinite(deadlineMs)
    ? `${DEADLINE_MARKER}${Math.round(deadlineMs)}`
    : "";
  return `${state}${AMOUNT_MARKER}${amount}${deadline}`;
}

export function checkoutAmountFromSyncStatus(
  status: string | null | undefined,
): number | null {
  return markerNumber(status, AMOUNT_MARKER);
}

export function checkoutDeadlineFromSyncStatus(
  status: string | null | undefined,
): number | null {
  return markerNumber(status, DEADLINE_MARKER);
}

export function checkoutStateFromSyncStatus(
  status: string | null | undefined,
): string | null {
  if (!status) return null;
  const markerIndex = status.indexOf("|");
  return markerIndex < 0 ? status : status.slice(0, markerIndex);
}
