import { format, parseISO } from "date-fns";

export function formatMoney(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}

export function formatTimeRange(startsAt: string, endsAt: string): string {
  const s = parseISO(startsAt);
  const e = parseISO(endsAt);
  return `${format(s, "h:mm a")} – ${format(e, "h:mm a")}`;
}

export function formatDateLabel(iso: string): string {
  return format(parseISO(iso), "EEE, MMM d, yyyy");
}

export function statusLabel(status: string): string {
  return status.replace(/_/g, " ");
}
