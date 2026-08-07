import type { Reservation } from "@/lib/types/reservation";

export const ON_PAR_KARAOKE_FAQ_URL = "https://onparbar.com/faq/";

function stripTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

export function publicAppBaseUrl(requestOrigin?: string): string | null {
  const configured =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.VERCEL_URL?.trim() ||
    requestOrigin?.trim() ||
    "";
  if (!configured) return null;
  const withProtocol = configured.startsWith("http")
    ? configured
    : `https://${configured}`;
  return stripTrailingSlash(withProtocol);
}

export function reservationModifyToken(reservation: Reservation): string {
  return reservation.reservationToken || reservation.confirmationCode;
}

export function buildReservationModifyUrl(
  reservation: Reservation,
  requestOrigin?: string,
): string | null {
  const base = publicAppBaseUrl(requestOrigin);
  if (!base) return null;

  const url = new URL("/modify", base);
  url.searchParams.set("id", reservation.id);
  url.searchParams.set("token", reservationModifyToken(reservation));
  return url.toString();
}
