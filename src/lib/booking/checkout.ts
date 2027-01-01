import { ROOM_CLEANING_MINUTES } from "@/lib/room-cleaning-shared";
import { addMinutes } from "date-fns";
import { resourceByCode } from "@/lib/constants";
import { isPubliclyBookable } from "@/lib/public-booking";
import {
  getImportedSchedule,
  mergeImportedReservations,
} from "@/lib/entertainment-schedule/client";
import {
  buildGoTabLiteCheckoutUrl,
  buildProtectedCheckoutUrl,
} from "@/lib/gotab/checkout-url";
import { checkoutSyncStatus } from "@/lib/gotab/checkout-state";
import { isGoTabConfigured } from "@/lib/gotab/config";
import { createDepositTab } from "@/lib/gotab/rest";
import { displayBookingTotalCents } from "@/lib/pricing";
import { isLocalPartyPricingPreview, type VenuePricingConfig } from "@/lib/pricing-config";
import { quotePartyRoomAddons, withPartyRoomPackage, type PartyRoomAddons } from "@/lib/party-room-package";
import { getVenuePricingSnapshot } from "@/lib/pricing-config-store";
import { demoUpdateReservation } from "@/lib/reservations/demo-store";
import {
  bookingSlotsForResource,
  CHECKOUT_HOLD_MINUTES,
  intervalFitsVenueHours,
  overlapsExisting,
} from "@/lib/reservations/availability";
import { generateConfirmationCode } from "@/lib/reservations/codes";
import { checkoutReservationNotes } from "@/lib/reservations/booking-origin";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { buildCheckoutBookingSms } from "@/lib/sms/messages";
import { sendSms } from "@/lib/sms/twilio";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { insertReservationAtomically } from "@/lib/supabase/atomic-reservations";
import { venueDayQueryBounds } from "@/lib/supabase/reservation-queries";
import type { Reservation } from "@/lib/types/reservation";
import { operatingDayInVenue } from "@/lib/venue-time";
import {
  CUSTOMER_PHONE_ERROR,
  isPlausibleUsPhoneNumber,
  normalizePhone,
} from "@/lib/phone";
import {
  buildVipPackage,
  encodeVipPackage,
  vipCatalogFromVenuePricing,
  type VipPackageRequest,
} from "@/lib/vip-package";
import { vipStartPolicyError } from "@/lib/vip-booking-policy";
import { assertKaraokeEndTime } from "@/lib/reservations/venue-hours";
import { partyRoomExtensionPrice } from "@/lib/booking/party-room-extension-price";

export type BookCheckoutInput = {
  resourceCode: string;
  guestName: string;
  guestEmail: string;
  guestPhone: string;
  partySize: number;
  startsAt: string;
  durationMinutes: number;
  vipPackage?: VipPackageRequest | null;
  partyRoomAddons?: PartyRoomAddons | null;
  checkoutOrigin?: string;
  excludeReservationId?: string;
  notes?: string | null;
  allowUnalignedStart?: boolean;
  sendPaymentLinkSms?: boolean;
  extensionSource?: Reservation;
  reservationDayExtension?: boolean;
};

export class BookingCheckoutInputError extends Error {}
export class BookingCheckoutConflictError extends Error {}

export function isGoTabPhoneValidationError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const message = error.message.toLowerCase();
  return (
    message.includes("gotab") &&
    (message.includes("phone") || message.includes("real number")) &&
    (message.includes("invalid") ||
      message.includes("valid") ||
      message.includes("real number"))
  );
}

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
  pricing?: VenuePricingConfig,
): number {
  return displayBookingTotalCents(
    resource,
    operatingDayInVenue(startsAt),
    durationMinutes / 60,
    pricing,
  );
}

export function checkoutChargeCents(totalOrDifferenceCents: number): number {
  return totalOrDifferenceCents;
}

export function bookingCheckoutChargeCents(
  reservation: Pick<Reservation, "priceCents">,
): number {
  return reservation.priceCents;
}

async function persistReservation(
  input: BookCheckoutInput,
  resource: NonNullable<ReturnType<typeof resourceByCode>>,
): Promise<{ reservation: Reservation; demo: boolean }> {
  let reservationNotes = checkoutReservationNotes(
    input.notes,
    input.sendPaymentLinkSms,
  );
  const endsAt = addMinutes(
    new Date(input.startsAt),
    input.durationMinutes,
  ).toISOString();
  if (resource.bookingType === "vip" && !input.vipPackage) {
    throw new BookingCheckoutInputError(
      "Build a VIP package before continuing to payment",
    );
  }
  const pricingSnapshot = await getVenuePricingSnapshot();
  let partyRoomPackage: ReturnType<typeof quotePartyRoomAddons> | null = null;
  if (resource.bookingType === "karaoke") {
    try { partyRoomPackage = quotePartyRoomAddons(input.partyRoomAddons, pricingSnapshot.config); }
    catch (error) { throw new BookingCheckoutInputError(error instanceof Error ? error.message : "Choose valid party room extras"); }
  }
  if (partyRoomPackage) reservationNotes = withPartyRoomPackage(reservationNotes, partyRoomPackage);
  const selectedVipPackage =
    resource.bookingType === "vip"
      ? buildVipPackage(
          input.vipPackage as VipPackageRequest,
          vipCatalogFromVenuePricing(
            pricingSnapshot.config,
            pricingSnapshot.updatedAt,
          ),
        )
      : null;
  const encodedVipPackage = selectedVipPackage
    ? encodeVipPackage(selectedVipPackage)
    : null;
  const priceCents =
    selectedVipPackage?.totalCents ??
    (input.extensionSource ? partyRoomExtensionPrice(input.extensionSource, input.durationMinutes, pricingSnapshot.config) : reservationTotalCents(
      resource,
      input.startsAt,
      input.durationMinutes,
      pricingSnapshot.config,
    ) + (partyRoomPackage?.totalCents ?? 0));
  const venueDay = operatingDayInVenue(input.startsAt);
  const imported = (await getImportedSchedule(venueDay, venueDay, { requireFresh: true })).reservations;

  const assertBookableSlot = (existing: Reservation[]) => {
    const bookable = input.allowUnalignedStart
      ? intervalFitsVenueHours(venueDay, input.startsAt, endsAt)
      : bookingSlotsForResource(
          venueDay,
          input.resourceCode,
          input.durationMinutes,
          existing,
          { excludeReservationId: input.excludeReservationId },
        ).some(
          (slot) =>
            slot.available &&
            slot.startsAt === new Date(input.startsAt).toISOString(),
        );
    if (!bookable) {
      throw new BookingCheckoutInputError(
        "Choose an available time during venue hours",
      );
    }
  };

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
        input.excludeReservationId,
      )
    ) {
      throw new BookingCheckoutConflictError(
        `That time is no longer available, including the ${ROOM_CLEANING_MINUTES}-minute room reset`,
      );
    }
    assertBookableSlot(dayReservations);

    const reservation = demoCreateReservation({
      resourceCode: input.resourceCode,
      guestName: input.guestName,
      guestEmail: input.guestEmail,
      guestPhone: input.guestPhone,
      partySize: input.partySize,
      startsAt: input.startsAt,
      durationMinutes: input.durationMinutes,
      markPaid: false,
      vipAddon: encodedVipPackage as Reservation["vipAddon"],
      vipBookingKind: resource.bookingType === "vip" ? "online" : null,
      notes: reservationNotes,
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
      input.excludeReservationId,
    )
  ) {
    throw new BookingCheckoutConflictError(
      `That time is no longer available, including the ${ROOM_CLEANING_MINUTES}-minute room reset`,
    );
  }
  assertBookableSlot(existing);

  const confirmationCode = generateConfirmationCode(input.resourceCode);
  const modifyToken = crypto.randomUUID();
  const insert = {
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
      vip_addon: encodedVipPackage,
      vip_booking_kind: resource.bookingType === "vip" ? "online" : null,
      notes: reservationNotes,
  };
  const data = input.reservationDayExtension && input.extensionSource
    ? await (async () => {
        const { data, error } = await supabase.rpc("create_reservation_day_extension", {
          p_source_id: input.extensionSource!.id,
          p_expected_updated_at: input.extensionSource!.updatedAt,
          p_reservation: insert,
        });
        if (error) throw new BookingCheckoutConflictError(error.message);
        return data as ReservationRow;
      })()
    : await insertReservationAtomically(
    supabase,
    insert,
    input.excludeReservationId,
  );
  return {
    reservation: rowToReservation(data),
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
  const goTabPayUrl = buildGoTabLiteCheckoutUrl(
    tab.href,
    reservation,
    phoneNumber,
    checkoutOrigin,
  );
  const payUrl =
    buildProtectedCheckoutUrl(reservation, checkoutOrigin) ?? goTabPayUrl;

  const patch = {
    gotabTabUuid: tab.tabUuid ?? null,
    gotabDepositTabUuid: tab.tabUuid ?? null,
    gotabReference: goTabPayUrl,
    gotabSyncStatus: checkoutSyncStatus(
      "checkout_created",
      chargeCents,
      Date.now() + CHECKOUT_HOLD_MINUTES * 60_000,
    ),
  };

  if (demo) {
    const updated = demoUpdateReservation(reservation.id, patch);
    return { payUrl, reservation: updated ?? reservation };
  }

  const supabase = createAdminClient();
  const { data, error } = await supabase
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
  if (error) {
    throw new Error(
      `GoTab checkout was created but could not be linked to the reservation: ${error.message}`,
    );
  }

  return {
    payUrl,
    reservation: rowToReservation(data as ReservationRow),
  };
}

export async function bookWithCheckout(
  input: BookCheckoutInput,
): Promise<BookCheckoutResult> {
  if (isLocalPartyPricingPreview()) {
    throw new BookingCheckoutInputError("Local pricing preview only. No payment link or reservation has been created.");
  }
  const resource = resourceByCode(input.resourceCode);
  if (!resource) throw new BookingCheckoutInputError("Unknown room");
  if (!isPubliclyBookable(resource)) {
    throw new BookingCheckoutInputError("VIP online booking is currently unavailable");
  }

  const guestName = input.guestName.trim();
  const guestEmail = input.guestEmail.trim().toLowerCase();
  if (guestName.length < 2 || guestName.length > 100) {
    throw new BookingCheckoutInputError("Enter the guest's full name");
  }
  if (
    guestEmail &&
    (guestEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guestEmail))
  ) {
    throw new BookingCheckoutInputError("Enter a valid email address");
  }
  if (!isPlausibleUsPhoneNumber(input.guestPhone)) {
    throw new BookingCheckoutInputError(CUSTOMER_PHONE_ERROR);
  }

  let guestPhone: string;
  try {
    guestPhone = normalizePhone(input.guestPhone);
  } catch {
    throw new BookingCheckoutInputError(CUSTOMER_PHONE_ERROR);
  }

  const startsAt = new Date(input.startsAt);
  if (Number.isNaN(startsAt.getTime())) {
    throw new BookingCheckoutInputError("Choose a valid start time");
  }
  if (resource.bookingType === "karaoke") {
    try {
      assertKaraokeEndTime(
        startsAt.toISOString(),
        addMinutes(startsAt, input.durationMinutes).toISOString(),
      );
    } catch (error) {
      throw new BookingCheckoutInputError(
        error instanceof Error ? error.message : "Choose a valid time",
      );
    }
  }

  if (
    !Number.isInteger(input.partySize) ||
    input.partySize < resource.capacityMin ||
    input.partySize > resource.capacityMax
  ) {
    throw new BookingCheckoutInputError(
      `Party size must be ${resource.capacityMin}-${resource.capacityMax}`,
    );
  }
  const durationHours = input.durationMinutes / 60;
  if (
    !Number.isInteger(durationHours) ||
    durationHours < resource.minHours ||
    durationHours > resource.maxHours
  ) {
    throw new BookingCheckoutInputError(
      `Duration must be a full hour between ${resource.minHours} and ${resource.maxHours} hours`,
    );
  }
  if (resource.bookingType === "vip" && input.durationMinutes !== 120) {
    throw new BookingCheckoutInputError("VIP seating is reserved for two hours");
  }
  if (resource.bookingType === "vip") {
    const policyError = vipStartPolicyError(
      startsAt,
      operatingDayInVenue(startsAt.toISOString()),
    );
    if (policyError) throw new BookingCheckoutInputError(policyError);
  }

  if (!isGoTabConfigured()) {
    throw new Error("Online payment is not configured yet");
  }

  const normalizedInput = { ...input, guestName, guestEmail, guestPhone };
  const { reservation: created, demo } = await persistReservation(
    normalizedInput,
    resource,
  );

  let checkout: Awaited<ReturnType<typeof attachGoTabCheckout>>;
  try {
    checkout = await attachGoTabCheckout(
      created,
      guestPhone,
      demo,
      input.checkoutOrigin,
      bookingCheckoutChargeCents(created),
    );
  } catch (error) {
    if (isGoTabPhoneValidationError(error)) {
      throw new BookingCheckoutInputError(CUSTOMER_PHONE_ERROR);
    }
    throw error;
  }
  const { reservation: withTab, payUrl } = checkout;

  const smsSent = input.sendPaymentLinkSms && withTab.guestPhone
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
