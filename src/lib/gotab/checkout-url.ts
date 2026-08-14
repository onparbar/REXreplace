import type { Reservation } from "@/lib/types/reservation";
import { parsePendingModification } from "@/lib/reservations/modification-metadata";

function stripTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

function formatPhoneForGoTab(phone?: string | null): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (!digits) return null;
  if (digits.length === 11 && digits.startsWith("1")) return digits.slice(1);
  return digits;
}

function configuredRedirectUrl(reservation: Reservation): string | null {
  const template = process.env.GOTAB_CHECKOUT_REDIRECT_URL?.trim();
  if (!template) return null;

  const token = reservation.reservationToken ?? reservation.confirmationCode;
  return template
    .replaceAll("{id}", encodeURIComponent(reservation.id))
    .replaceAll("{token}", encodeURIComponent(token))
    .replaceAll(
      "{confirmationCode}",
      encodeURIComponent(reservation.confirmationCode),
    );
}

function defaultRedirectUrl(
  reservation: Reservation,
  requestOrigin?: string,
): string | null {
  const configured = configuredRedirectUrl(reservation);
  if (configured) return configured;

  const base =
    process.env.NEXT_PUBLIC_APP_URL?.trim() || requestOrigin?.trim() || "";
  if (!base) return null;

  const url = new URL("/api/gotab/return", stripTrailingSlash(base));
  url.searchParams.set("id", reservation.id);
  url.searchParams.set(
    "token",
    reservation.reservationToken ?? reservation.confirmationCode,
  );
  const modification = parsePendingModification(reservation.notes);
  if (
    modification?.modificationKind === "vip_addons" &&
    modification.previousReservationToken
  ) {
    url.searchParams.set("returnTo", "vip-addons");
    url.searchParams.set("returnId", modification.replacesReservationId);
    url.searchParams.set("returnToken", modification.previousReservationToken);
  }
  return url.toString();
}

export function buildGoTabLiteCheckoutUrl(
  href: string,
  reservation: Reservation,
  phoneNumber?: string | null,
  requestOrigin?: string,
): string {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return href;
  }

  url.searchParams.set("mode", "lite");

  const phone = formatPhoneForGoTab(phoneNumber || reservation.guestPhone);
  if (phone) {
    url.searchParams.set("phone", phone);
  }

  const redirect = defaultRedirectUrl(reservation, requestOrigin);
  if (redirect) {
    url.searchParams.set("redirect", redirect);
  }

  return url.toString();
}

export function buildProtectedCheckoutUrl(
  reservation: Reservation,
  requestOrigin?: string,
): string | null {
  const base =
    process.env.NEXT_PUBLIC_APP_URL?.trim() || requestOrigin?.trim() || "";
  if (!base) return null;
  const url = new URL("/api/gotab/checkout", stripTrailingSlash(base));
  url.searchParams.set("id", reservation.id);
  url.searchParams.set(
    "token",
    reservation.reservationToken ?? reservation.confirmationCode,
  );
  return url.toString();
}
