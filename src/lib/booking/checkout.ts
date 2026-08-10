import { addMinutes } from "date-fns";
import { resourceByCode } from "@/lib/constants";
import {
  getImportedSchedule,
  mergeImportedReservations,
} from "@/lib/entertainment-schedule/client";
import { buildGoTabLiteCheckoutUrl } from "@/lib/gotab/checkout-url";
import { isGoTabConfigured } from "@/lib/gotab/config";
import { createDepositTab } from "@/lib/gotab/rest";
import { displayBookingTotalCents } from "@/lib/pricing";
import { demoUpdateReservation } from "@/lib/reservations/demo-store";
import { overlapsExisting } from "@/lib/reservations/availability";
import { generateConfirmationCode } from "@/lib/reservations/codes";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { buildCheckoutBookingSms } from "@/lib/sms/messages";
import { sendSms } from "@/lib/sms/twilio";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { venueDayQueryBounds } from "@/lib/supabase/reservation-queries";
import type { Reservation } from "@/lib/types/reservation";
import { reservationDayInVenue } from "@/lib/venue-time";

export type BookCheckoutInput = {
  resourceCode: string;
  guestName: string;
  guestEmail: string;
  guestPhone: string;
  partySize: number;
  startsAt: string;
  durationMinutes: number;
  vipAddon?: Reservation["vipAddon"];
  checkoutOrigin?: string;
};

export type BookCheckoutResult = {
  reservation: Reservation;
  payUrl: string | null;
  singaCode: string | null;
  smsSent: boolean;
  emailSent: boolean;
  demo: boolean;
};

export function reservationTotalCents(
  resource: NonNullable<ReturnType<typeof resourceByCode>>,
  startsAt: string,
  durationMinutes: number,
): number {
  return displayBookingTotalCents(
    resource,
    reservationDayInVenue(startsAt),
    durationMinutes / 60,
  );
}

export function checkoutChargeCents(totalOrDifferenceCents: number): number {
  const testCents = Number(process.env.BOOKING_TEST_AMOUNT_CENTS);
  if (testCents > 0) return testCents;
  return totalOrDifferenceCents;
}

async function persistReservation(
  input: BookCheckoutInput,
  resource: NonNullable<ReturnType<typeof resourceByCode>>,
): Promise<{ reservation: Reservation; demo: boolean }> {
  const endsAt = addMinutes(
    new Date(input.startsAt),
    input.durationMinutes,
  ).toISOString();
  const priceCents = reservationTotalCents(
    resource,
    input.startsAt,
    input.durationMinutes,
  );
  const venueDay = reservationDayInVenue(input.startsAt);
  const imported = (await getImportedSchedule(venueDay, venueDay)).reservations;

  if (!isSupabaseConfigured()) {
    const { demoListReservations, demoCreateReservation } = await import(
      "@/lib/reservations/demo-store"
    );
    const dayReservations = mergeImportedReservations(
      demoListReservations(venueDay),
      imported,
    );
    if (
      overlapsExisting(
        dayReservations,
        input.resourceCode,
        input.startsAt,
        endsAt,
      )
    ) {
      throw new Error("That time is no longer available, including the 20-minute room reset");
    }

    const reservation = demoCreateReservation({
      resourceCode: input.resourceCode,
      guestName: input.guestName,
      guestEmail: input.guestEmail,
      guestPhone: input.guestPhone,
      partySize: input.partySize,
      startsAt: input.startsAt,
      durationMinutes: input.durationMinutes,
      markPaid: false,
      vipAddon: input.vipAddon ?? null,
      vipBookingKind: resource.bookingType === "vip" ? "online" : null,
    });
    reservation.priceCents = priceCents;
    reservation.paymentStatus = "pending";
    reservation.status = "pending_payment";
    return { reservation, demo: true };
  }

  const supabase = createAdminClient();
  const { start, end } = venueDayQueryBounds(venueDay);
  const { data: existingRows } = await supabase
    .from("reservations")
    .select("*")
    .eq("resource_code", input.resourceCode)
    .gte("starts_at", start)
    .lte("starts_at", end);

  const existing = mergeImportedReservations(
    (existingRows ?? []).map((row) => rowToReservation(row as ReservationRow)),
    imported,
  );
  if (
    overlapsExisting(
      existing,
      input.resourceCode,
      input.startsAt,
      endsAt,
    )
  ) {
    throw new Error("That time is no longer available, including the 20-minute room reset");
  }

  const confirmationCode = generateConfirmationCode(input.resourceCode);
  const modifyToken = crypto.randomUUID();
  const { data, error } = await supabase
    .from("reservations")
    .insert({
      confirmation_code: confirmationCode,
      reservation_token: modifyToken,
      resource_code: input.resourceCode,
      booking_type: resource.bookingType,
      guest_name: input.guestName,
      guest_email: input.guestEmail,
      guest_phone: input.guestPhone,
      party_size: input.partySize,
      starts_at: input.startsAt,
      ends_at: endsAt,
      duration_minutes: input.durationMinutes,
      price_cents: priceCents,
      payment_status: "pending",
      status: "pending_payment",
      vip_addon: input.vipAddon ?? null,
      vip_booking_kind: resource.bookingType === "vip" ? "online" : null,
    })
    .select("*")
    .single();

  if (error) throw new Error(error.message);
  return {
    reservation: rowToReservation(data as ReservationRow),
    demo: false,
  };
}

export async function attachGoTabCheckout(
  reservation: Reservation,
  phoneNumber: string,
  demo: boolean,
  checkoutOrigin?: string,
  chargeCents = checkoutChargeCents(reservation.priceCents),
): Promise<{ payUrl: string | null; reservation: Reservation }> {
  if (!isGoTabConfigured()) {
    return { payUrl: null, reservation };
  }

  const tab = await createDepositTab(
    reservation,
    chargeCents,
    phoneNumber,
  );

  if (!tab.href) {
    throw new Error("GoTab did not return a payment link");
  }
  const payUrl = buildGoTabLiteCheckoutUrl(
    tab.href,
    reservation,
    phoneNumber,
    checkoutOrigin,
  );

  const patch = {
    gotabTabUuid: tab.tabUuid ?? null,
    gotabDepositTabUuid: tab.tabUuid ?? null,
    gotabReference: tab.tabUuid ?? null,
    gotabSyncStatus: "checkout_created",
  };

  if (demo) {
    const updated = demoUpdateReservation(reservation.id, patch);
    return { payUrl, reservation: updated ?? reservation };
  }

  const supabase = createAdminClient();
  const { data } = await supabase
    .from("reservations")
    .update({
      gotab_tab_uuid: patch.gotabTabUuid,
      gotab_deposit_tab_uuid: patch.gotabDepositTabUuid,
      gotab_reference: patch.gotabReference,
      gotab_sync_status: patch.gotabSyncStatus,
    })
    .eq("id", reservation.id)
    .select("*")
    .single();

  return {
    payUrl,
    reservation: data
      ? rowToReservation(data as ReservationRow)
      : { ...reservation, ...patch },
  };
}

export async function bookWithCheckout(
  input: BookCheckoutInput,
): Promise<BookCheckoutResult> {
  const resource = resourceByCode(input.resourceCode);
  if (!resource) throw new Error("Unknown room");

  if (!isGoTabConfigured()) {
    throw new Error("Online payment is not configured yet");
  }

  const { reservation: created, demo } = await persistReservation(
    input,
    resource,
  );

  const { reservation: withTab, payUrl } = await attachGoTabCheckout(
    created,
    input.guestPhone,
    demo,
    input.checkoutOrigin,
  );

  const smsSent = withTab.guestPhone
    ? await sendSms(
        withTab.guestPhone,
        buildCheckoutBookingSms(withTab, payUrl),
      )
    : false;

  return {
    reservation: withTab,
    payUrl,
    singaCode: null,
    smsSent,
    emailSent: false,
    demo,
  };
}
