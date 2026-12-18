export const ROOM_ADS_ID = "AW-17029963522";
export const ROOM_ADS_DESTINATION = `${ROOM_ADS_ID}/r7j-CIy6-MsdEIK-wrg_`;

export type RoomBookingReceipt = {
  type: "party_room";
  status: "confirmed";
  paymentStatus: "paid";
  reservationId: string;
  subtotalCents: number;
};

export type Gtag = (...args: unknown[]) => void;
const reported = new Set<string>();

export function reportRoomBooking(
  receipt: unknown,
  adsAllowed: boolean,
  gtag: Gtag | undefined,
): boolean {
  if (adsAllowed !== true || typeof gtag !== "function" || !receipt || typeof receipt !== "object") return false;
  const value = receipt as RoomBookingReceipt;
  if (value.type !== "party_room" || value.status !== "confirmed" || value.paymentStatus !== "paid" ||
    typeof value.reservationId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(value.reservationId) ||
    reported.has(value.reservationId) || !Number.isSafeInteger(value.subtotalCents) || value.subtotalCents <= 0) return false;
  try {
    gtag("event", "conversion", {
      send_to: ROOM_ADS_DESTINATION,
      value: value.subtotalCents / 100,
      currency: "USD",
      transaction_id: value.reservationId,
      // Never let the tag inherit the confirmation URL's private access token.
      page_location: "https://onparbookings.com/payment-confirmed",
      page_referrer: "",
    });
    reported.add(value.reservationId);
    return true;
  } catch {
    return false;
  }
}

export function isRoomAdsPage(pathname: string, source: string | null): boolean {
  return (pathname === "/" || pathname === "/payment-confirmed") && source !== "buy" && source !== "checkin";
}

export function roomAdsEnabled(origin: string): boolean {
  // Local development, previews and kiosks must never send test conversions.
  return origin === "https://onparbookings.com";
}
