import { ROOM_CLEANING_MINUTES } from "@/lib/room-cleaning-shared";
import { addMinutes } from "date-fns";
import { parsePartyRoomPackage } from "@/lib/party-room-package";
import { resourceByCode } from "@/lib/constants";
import {
  attachGoTabCheckout,
  checkoutChargeCents,
  reservationTotalCents,
} from "@/lib/booking/checkout";
import {
  getImportedSchedule,
  mergeImportedReservations,
} from "@/lib/entertainment-schedule/client";
import { sendBookingConfirmationEmail } from "@/lib/email/send";
import { getVipCatalog } from "@/lib/event-host/vip-catalog";
import {
  availableSlotsForResource,
  overlapsExisting,
  type AvailableSlot,
} from "@/lib/reservations/availability";
import {
  demoCreateReservation,
  demoDeleteReservation,
  demoGetReservation,
  demoListReservations,
  demoUpdateReservation,
} from "@/lib/reservations/demo-store";
import { generateConfirmationCode } from "@/lib/reservations/codes";
import {
  encodePendingModification,
  parsePendingModification,
} from "@/lib/reservations/modification-metadata";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { buildModifiedBookingSms } from "@/lib/sms/messages";
import { sendSms } from "@/lib/sms/twilio";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  insertReservationAtomically,
  moveReservationAtomically,
} from "@/lib/supabase/atomic-reservations";
import {
  filterRowsByVenueDay,
  venueDayQueryBounds,
} from "@/lib/supabase/reservation-queries";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import type { Reservation } from "@/lib/types/reservation";
import { operatingDayInVenue } from "@/lib/venue-time";
import { modificationPriceQuote } from "@/lib/pricing";
import { isLocalPartyPricingPreview, type VenuePricingConfig } from "@/lib/pricing-config";
import { getVenuePricingSnapshot } from "@/lib/pricing-config-store";
import {
  buildVipPackageIncrease,
  encodeVipPackage,
  parseVipPackage,
  type VipCatalog,
  type VipPackage,
  type VipPackageIncrease,
  type VipPackageLineItem,
  type VipPackageRequest,
} from "@/lib/vip-package";
import {
  CUSTOMER_MODIFICATION_LEAD_MINUTES,
  customerModificationStartError,
} from "@/lib/reservations/customer-policy";
import { reservationModifyToken } from "./customer-links";

const MODIFIABLE_STATUSES = new Set(["confirmed"]);

export type CustomerModifyReservation = Pick<
  Reservation,
  | "id"
  | "confirmationCode"
  | "resourceCode"
  | "resourceName"
  | "bookingType"
  | "guestName"
  | "guestEmail"
  | "partySize"
  | "startsAt"
  | "endsAt"
  | "durationMinutes"
  | "priceCents"
  | "paymentStatus"
  | "status"
  | "vipAddon"
  | "vipBookingKind"
>;

export type CustomerModifyQuote = {
  previousTotalCents: number;
  nextTotalCents: number;
  additionalAmountCents: number;
  paymentRequired: boolean;
};

export type CustomerModifyPayload = {
  reservation: CustomerModifyReservation;
  date: string;
  resourceCode: string;
  durationMinutes: number;
  slots: AvailableSlot[];
  quote: CustomerModifyQuote;
  modifiable: boolean;
  reason: string | null;
  payUrl?: string | null;
  smsSent?: boolean;
  emailSent?: boolean;
  vipCatalog?: VipCatalog;
  vipPackage?: VipPackage;
};

type ProposedChange = {
  startsAt: string;
  resourceCode: string;
  durationMinutes: number;
};

function assertToken(reservation: Reservation, token: string): void {
  const expected = reservationModifyToken(reservation);
  if (!token || token !== expected) {
    throw new Error("This reservation link is invalid or expired");
  }
}

function toCustomerReservation(
  reservation: Reservation,
): CustomerModifyReservation {
  return {
    id: reservation.id,
    confirmationCode: reservation.confirmationCode,
    resourceCode: reservation.resourceCode,
    resourceName: reservation.resourceName,
    bookingType: reservation.bookingType,
    guestName: reservation.guestName,
    guestEmail: reservation.guestEmail,
    partySize: reservation.partySize,
    startsAt: reservation.startsAt,
    endsAt: reservation.endsAt,
    durationMinutes: reservation.durationMinutes,
    priceCents: reservation.priceCents,
    paymentStatus: reservation.paymentStatus,
    status: reservation.status,
    vipAddon: reservation.vipAddon,
    vipBookingKind: reservation.vipBookingKind,
  };
}

function modificationBlockedReason(reservation: Reservation): string | null {
  if (!MODIFIABLE_STATUSES.has(reservation.status)) {
    return "This reservation can no longer be modified online.";
  }
  if (reservation.paymentStatus !== "paid") {
    return "Complete payment before changing this reservation.";
  }
  if (
    parsePendingModification(reservation.notes)?.modificationKind ===
    "vip_addons"
  ) {
    return "A VIP add-on payment is already pending. Use the GoTab link in your text to finish it.";
  }
  if (new Date(reservation.endsAt) <= new Date()) {
    return "This reservation has already ended and can no longer be changed.";
  }
  const changePolicyError = customerModificationStartError(
    new Date(reservation.startsAt),
  );
  if (changePolicyError) return changePolicyError;
  return null;
}

function requireVipPackage(reservation: Reservation): VipPackage {
  const vipPackage = parseVipPackage(reservation.vipAddon);
  if (!vipPackage) {
    throw new Error("This VIP package cannot be modified online");
  }
  return vipPackage;
}

function validateSelection(
  reservation: Reservation,
  resourceCode: string,
  durationMinutes: number,
) {
  const resource = resourceByCode(resourceCode);
  if (!resource || resource.bookingType !== reservation.bookingType) {
    throw new Error("Choose a valid room of the same booking type");
  }
  if (
    reservation.partySize < resource.capacityMin ||
    reservation.partySize > resource.capacityMax
  ) {
    throw new Error(`${resource.name} does not fit this party size`);
  }

  const stepMinutes = 60;
  if (
    !Number.isInteger(durationMinutes) ||
    durationMinutes < resource.minHours * 60 ||
    durationMinutes > resource.maxHours * 60 ||
    durationMinutes % stepMinutes !== 0
  ) {
    throw new Error(
      `Duration must be between ${resource.minHours} and ${resource.maxHours} hours`,
    );
  }
  return resource;
}

export function quoteCustomerReservationChange(
  reservation: Reservation,
  resourceCode: string,
  startsAt: string,
  durationMinutes: number,
  venuePricing?: VenuePricingConfig,
): CustomerModifyQuote {
  const currentResource = resourceByCode(reservation.resourceCode);
  const nextResource = validateSelection(
    reservation,
    resourceCode,
    durationMinutes,
  );
  if (!currentResource) throw new Error("The current room is no longer available");

  const vipPackage = parseVipPackage(reservation.vipAddon);
  const previousTotalCents = vipPackage?.totalCents ?? reservation.priceCents;
  const nextTotalCents =
    vipPackage && nextResource.bookingType === "vip"
      ? vipPackage.totalCents
      : reservationTotalCents(
          nextResource,
          startsAt,
          durationMinutes,
          venuePricing,
        ) + (parsePartyRoomPackage(reservation.notes)?.totalCents ?? 0);
  const pricing = modificationPriceQuote(
    previousTotalCents,
    nextTotalCents,
  );
  return {
    previousTotalCents: pricing.previousPaidCents,
    nextTotalCents: pricing.nextRetailCents,
    additionalAmountCents: pricing.additionalAmountCents,
    paymentRequired: pricing.additionalAmountCents > 0,
  };
}

async function getReservation(id: string): Promise<{
  reservation: Reservation | null;
  demo: boolean;
}> {
  if (!isSupabaseConfigured()) {
    return { reservation: demoGetReservation(id), demo: true };
  }

  const { data, error } = await createAdminClient()
    .from("reservations")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return {
    reservation: data ? rowToReservation(data as ReservationRow) : null,
    demo: false,
  };
}

async function listExistingForDay(
  dayIso: string,
  resourceCode: string,
  demo: boolean,
): Promise<Reservation[]> {
  let local: Reservation[];
  if (demo) {
    local = demoListReservations(dayIso).filter(
      (reservation) => reservation.resourceCode === resourceCode,
    );
  } else {
    const { start, end } = venueDayQueryBounds(dayIso);
    const { data, error } = await createAdminClient()
      .from("reservations")
      .select("*")
      .eq("resource_code", resourceCode)
      .gte("starts_at", start)
      .lte("starts_at", end);

    if (error) throw new Error(error.message);
    local = filterRowsByVenueDay((data ?? []) as ReservationRow[], dayIso).map(
      (row) => rowToReservation(row),
    );
  }

  const imported = (await getImportedSchedule(dayIso, dayIso, { requireFresh: true })).reservations;
  return mergeImportedReservations(local, imported).filter(
    (reservation) => reservation.resourceCode === resourceCode,
  );
}

async function deleteReservation(id: string, demo: boolean): Promise<void> {
  if (demo) {
    demoDeleteReservation(id);
    return;
  }
  const { error } = await createAdminClient()
    .from("reservations")
    .delete()
    .eq("id", id);
  if (error) throw new Error(error.message);
}

async function persistFreeChange(
  reservation: Reservation,
  demo: boolean,
  change: ProposedChange,
  nextEndsAt: string,
  nextTotalCents: number,
): Promise<Reservation> {
  const resource = resourceByCode(change.resourceCode);
  if (!resource) throw new Error("Unknown room");
  const confirmationCode =
    change.resourceCode === reservation.resourceCode
      ? reservation.confirmationCode
      : generateConfirmationCode(change.resourceCode);

  if (demo) {
    return (
      demoUpdateReservation(reservation.id, {
        confirmationCode,
        resourceCode: resource.code,
        resourceName: resource.name,
        startsAt: change.startsAt,
        endsAt: nextEndsAt,
        durationMinutes: change.durationMinutes,
        priceCents: nextTotalCents,
        gotabSyncStatus: "modified_by_guest",
      }) ?? reservation
    );
  }

  const data = await moveReservationAtomically(createAdminClient(), {
    reservationId: reservation.id,
    confirmationCode,
    resourceCode: resource.code,
    bookingType: resource.bookingType,
    startsAt: change.startsAt,
    endsAt: nextEndsAt,
    durationMinutes: change.durationMinutes,
    priceCents: nextTotalCents,
    gotabSyncStatus: "modified_by_guest",
    expectedUpdatedAt: reservation.updatedAt,
  });
  return rowToReservation(data);
}

async function createPendingReplacement(
  reservation: Reservation,
  demo: boolean,
  change: ProposedChange,
  nextEndsAt: string,
  quote: CustomerModifyQuote,
  vipAddon = reservation.vipAddon,
  modificationKind: "reservation_change" | "vip_addons" = "reservation_change",
  addedItems: VipPackageLineItem[] = [],
): Promise<Reservation> {
  const resource = resourceByCode(change.resourceCode);
  if (!resource) throw new Error("Unknown room");
  const notes = encodePendingModification({
    replacesReservationId: reservation.id,
    previousConfirmationCode: reservation.confirmationCode,
    previousReservationToken: reservationModifyToken(reservation),
    previousNotes: reservation.notes,
    additionalAmountCents: quote.additionalAmountCents,
    modificationKind,
    addedItems: addedItems.map(({ code, label, quantity, totalCents }) => ({
      code,
      label,
      quantity,
      totalCents,
    })),
  });

  if (demo) {
    const created = demoCreateReservation({
      resourceCode: resource.code,
      guestName: reservation.guestName,
      guestEmail: reservation.guestEmail ?? undefined,
      guestPhone: reservation.guestPhone ?? undefined,
      partySize: reservation.partySize,
      startsAt: change.startsAt,
      durationMinutes: change.durationMinutes,
      paymentStatus: "pending",
      status: "pending_payment",
      notes,
      vipAddon,
      vipBookingKind: reservation.vipBookingKind,
    });
    return (
      demoUpdateReservation(created.id, {
        priceCents:
          quote.previousTotalCents + quote.additionalAmountCents,
      }) ??
      created
    );
  }

  const data = await insertReservationAtomically(
    createAdminClient(),
    {
      confirmation_code: generateConfirmationCode(resource.code),
      reservation_token: crypto.randomUUID(),
      resource_code: resource.code,
      booking_type: resource.bookingType,
      guest_name: reservation.guestName,
      guest_email: reservation.guestEmail,
      guest_phone: reservation.guestPhone,
      party_size: reservation.partySize,
      starts_at: change.startsAt,
      ends_at: nextEndsAt,
      duration_minutes: change.durationMinutes,
      price_cents: quote.previousTotalCents + quote.additionalAmountCents,
      payment_status: "pending",
      status: "pending_payment",
      notes,
      vip_addon: vipAddon,
      vip_booking_kind: reservation.vipBookingKind,
      gotab_sync_status: "modification_payment_pending",
    },
    reservation.id,
  );
  return rowToReservation(data);
}

async function sendUpdatedConfirmation(
  reservation: Reservation,
  requestOrigin?: string,
): Promise<{ smsSent: boolean; emailSent: boolean }> {
  const [smsSent, email] = await Promise.all([
    reservation.guestPhone
      ? sendSms(
          reservation.guestPhone,
          buildModifiedBookingSms(reservation, requestOrigin),
        )
      : Promise.resolve(false),
    sendBookingConfirmationEmail({ reservation, appOrigin: requestOrigin }),
  ]);
  return { smsSent, emailSent: email.sent };
}

export async function loadCustomerModifyReservation(
  id: string,
  token: string,
  date?: string | null,
  requestedResourceCode?: string | null,
  requestedDurationMinutes?: number | null,
): Promise<CustomerModifyPayload> {
  const { reservation, demo } = await getReservation(id);
  if (!reservation) throw new Error("Reservation not found");
  assertToken(reservation, token);

  const day = (date || operatingDayInVenue(reservation.startsAt)).slice(0, 10);
  const resourceCode = requestedResourceCode || reservation.resourceCode;
  const durationMinutes =
    Number(requestedDurationMinutes) || reservation.durationMinutes;
  validateSelection(reservation, resourceCode, durationMinutes);

  const blockedReason = modificationBlockedReason(reservation);
  if (reservation.bookingType === "vip") {
    const vipPackage = requireVipPackage(reservation);
    return {
      reservation: toCustomerReservation(reservation),
      date: operatingDayInVenue(reservation.startsAt),
      resourceCode: reservation.resourceCode,
      durationMinutes: reservation.durationMinutes,
      slots: [],
      quote: {
        previousTotalCents: vipPackage.totalCents,
        nextTotalCents: vipPackage.totalCents,
        additionalAmountCents: 0,
        paymentRequired: false,
      },
      modifiable: !blockedReason,
      reason: blockedReason,
      vipCatalog: await getVipCatalog(),
      vipPackage,
    };
  }
  const existing = blockedReason
    ? []
    : await listExistingForDay(day, resourceCode, demo);
  const slots = blockedReason
    ? []
    : availableSlotsForResource(day, resourceCode, durationMinutes, existing, {
        excludeReservationId: reservation.id,
        minimumLeadMinutes: CUSTOMER_MODIFICATION_LEAD_MINUTES,
      });
  const quoteStartsAt =
    slots[0]?.startsAt ||
    (day === operatingDayInVenue(reservation.startsAt)
      ? reservation.startsAt
      : `${day}T12:00:00.000Z`);
  const pricing = (await getVenuePricingSnapshot()).config;

  return {
    reservation: toCustomerReservation(reservation),
    date: day,
    resourceCode,
    durationMinutes,
    slots,
    quote: quoteCustomerReservationChange(
      reservation,
      resourceCode,
      quoteStartsAt,
      durationMinutes,
      pricing,
    ),
    modifiable: !blockedReason,
    reason: blockedReason,
  };
}

export async function addVipReservationAddons(
  id: string,
  token: string,
  request: VipPackageRequest,
  requestOrigin?: string,
): Promise<CustomerModifyPayload & { vipIncrease: VipPackageIncrease }> {
  if (isLocalPartyPricingPreview()) throw new Error("Reservation changes are disabled in the local pricing preview.");
  const { reservation, demo } = await getReservation(id);
  if (!reservation) throw new Error("Reservation not found");
  assertToken(reservation, token);
  if (reservation.bookingType !== "vip") {
    throw new Error("Add-on changes are only available for VIP reservations");
  }

  const blockedReason = modificationBlockedReason(reservation);
  if (blockedReason) throw new Error(blockedReason);
  if (!reservation.guestPhone) {
    throw new Error("A phone number is required to pay for VIP add-ons");
  }

  const currentPackage = requireVipPackage(reservation);
  const catalog = await getVipCatalog();
  const vipIncrease = buildVipPackageIncrease(
    currentPackage,
    request,
    catalog,
  );
  const encodedVipPackage = encodeVipPackage(vipIncrease.package);
  const quote: CustomerModifyQuote = {
    previousTotalCents: currentPackage.totalCents,
    nextTotalCents: vipIncrease.package.totalCents,
    additionalAmountCents: vipIncrease.additionalAmountCents,
    paymentRequired: true,
  };
  const previousNotes = reservation.notes;
  const notes = encodePendingModification({
    replacesReservationId: reservation.id,
    previousConfirmationCode: reservation.confirmationCode,
    previousReservationToken: reservationModifyToken(reservation),
    previousNotes,
    additionalAmountCents: quote.additionalAmountCents,
    modificationKind: "vip_addons",
    nextVipAddon: encodedVipPackage,
    nextTotalCents: vipIncrease.package.totalCents,
    addedItems: vipIncrease.addedItems.map(
      ({ code, label, quantity, totalCents }) => ({
        code,
        label,
        quantity,
        totalCents,
      }),
    ),
  });
  let pendingReservation: Reservation;
  if (demo) {
    pendingReservation =
      demoUpdateReservation(reservation.id, { notes }) ?? reservation;
  } else {
    let update = createAdminClient()
      .from("reservations")
      .update({ notes })
      .eq("id", reservation.id);
    update = previousNotes
      ? update.eq("notes", previousNotes)
      : update.is("notes", null);
    const { data, error } = await update
      .select("*")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) {
      throw new Error(
        "This VIP package changed in another window. Reload before adding items.",
      );
    }
    pendingReservation = rowToReservation(data as ReservationRow);
  }

  try {
    const checkout = await attachGoTabCheckout(
      {
        ...pendingReservation,
        vipAddon: encodedVipPackage,
        priceCents: vipIncrease.package.totalCents,
      },
      reservation.guestPhone,
      demo,
      requestOrigin,
      vipIncrease.additionalAmountCents,
    );
    if (!checkout.payUrl) {
      throw new Error("Online payment is not configured for VIP add-ons");
    }
    return {
      reservation: toCustomerReservation(checkout.reservation),
      date: operatingDayInVenue(reservation.startsAt),
      resourceCode: reservation.resourceCode,
      durationMinutes: reservation.durationMinutes,
      slots: [],
      quote,
      modifiable: false,
      reason:
        "Your current VIP package stays in place until the add-on payment is complete.",
      payUrl: checkout.payUrl,
      smsSent: false,
      emailSent: false,
      vipCatalog: catalog,
      vipPackage: vipIncrease.package,
      vipIncrease,
    };
  } catch (error) {
    if (demo) {
      demoUpdateReservation(reservation.id, { notes: previousNotes });
    } else {
      const rollback = createAdminClient()
        .from("reservations")
        .update({ notes: previousNotes })
        .eq("id", reservation.id)
        .eq("notes", notes);
      await rollback;
    }
    throw error;
  }
}

export async function modifyReservation(
  id: string,
  token: string,
  change: ProposedChange,
  requestOrigin?: string,
): Promise<CustomerModifyPayload> {
  if (isLocalPartyPricingPreview()) throw new Error("Reservation changes are disabled in the local pricing preview.");
  const { reservation, demo } = await getReservation(id);
  if (!reservation) throw new Error("Reservation not found");
  assertToken(reservation, token);

  const blockedReason = modificationBlockedReason(reservation);
  if (blockedReason) throw new Error(blockedReason);
  if (reservation.bookingType === "vip") {
    throw new Error(
      "VIP room, date, and time cannot be changed online. You may only add package items.",
    );
  }
  const nextResource = validateSelection(
    reservation,
    change.resourceCode,
    change.durationMinutes,
  );

  const nextStartsAt = new Date(change.startsAt);
  if (Number.isNaN(nextStartsAt.getTime())) {
    throw new Error("Choose a valid start time");
  }
  const startsAt = nextStartsAt.toISOString();
  const nextEndsAt = addMinutes(nextStartsAt, change.durationMinutes).toISOString();
  const day = operatingDayInVenue(startsAt);
  const changePolicyError = customerModificationStartError(nextStartsAt);
  if (changePolicyError) throw new Error(changePolicyError);
  const existing = await listExistingForDay(day, nextResource.code, demo);
  const available = availableSlotsForResource(
    day,
    nextResource.code,
    change.durationMinutes,
    existing,
    {
      excludeReservationId: reservation.id,
      minimumLeadMinutes: CUSTOMER_MODIFICATION_LEAD_MINUTES,
    },
  );

  if (!available.some((slot) => slot.startsAt === startsAt)) {
    if (
      overlapsExisting(
        existing,
        nextResource.code,
        startsAt,
        nextEndsAt,
        reservation.id,
      )
    ) {
      throw new Error(
        `That time is no longer available, including the ${ROOM_CLEANING_MINUTES}-minute room reset`,
      );
    }
    throw new Error("Choose one of the available times");
  }

  const normalizedChange = {
    startsAt,
    resourceCode: nextResource.code,
    durationMinutes: change.durationMinutes,
  };
  const pricing = (await getVenuePricingSnapshot()).config;
  const quote = quoteCustomerReservationChange(
    reservation,
    nextResource.code,
    startsAt,
    change.durationMinutes,
    pricing,
  );

  if (!quote.paymentRequired) {
    const updated = await persistFreeChange(
      reservation,
      demo,
      normalizedChange,
      nextEndsAt,
      quote.previousTotalCents,
    );
    const sent = await sendUpdatedConfirmation(updated, requestOrigin);
    const payload = await loadCustomerModifyReservation(
      updated.id,
      reservationModifyToken(updated),
      day,
      updated.resourceCode,
      updated.durationMinutes,
    );
    return { ...payload, ...sent };
  }

  if (!reservation.guestPhone) {
    throw new Error("A phone number is required to pay for this change");
  }

  const replacement = await createPendingReplacement(
    reservation,
    demo,
    normalizedChange,
    nextEndsAt,
    quote,
  );
  try {
    const checkout = await attachGoTabCheckout(
      replacement,
      reservation.guestPhone,
      demo,
      requestOrigin,
      checkoutChargeCents(quote.additionalAmountCents),
    );
    if (!checkout.payUrl) {
      throw new Error("Online payment is not configured for reservation changes");
    }
    return {
      reservation: toCustomerReservation(checkout.reservation),
      date: day,
      resourceCode: nextResource.code,
      durationMinutes: change.durationMinutes,
      slots: [],
      quote,
      modifiable: false,
      reason: "Your current reservation remains active until the additional payment is complete.",
      payUrl: checkout.payUrl,
      smsSent: false,
      emailSent: false,
    };
  } catch (error) {
    await deleteReservation(replacement.id, demo);
    throw error;
  }
}
