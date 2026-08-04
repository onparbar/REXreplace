import { format, parseISO } from "date-fns";
import { formatVenueTime } from "@/lib/venue-time";

export function formatMoney(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}

export function formatTimeRange(startsAt: string, endsAt: string): string {
  return `${formatVenueTime(startsAt)} – ${formatVenueTime(endsAt)}`;
}

export function formatDateLabel(iso: string): string {
  return format(parseISO(iso), "EEE, MMM d, yyyy");
}

export function statusLabel(status: string): string {
  return status.replace(/_/g, " ");
}

export function formatCountdown(totalSeconds: number): string {
  const seconds = Math.max(0, totalSeconds);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${minutes}:${String(secs).padStart(2, "0")}`;
}
