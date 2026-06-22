import { addMinutes } from "date-fns";
import { resourceByCode } from "@/lib/constants";
import { sendBookingConfirmationEmail } from "@/lib/email/send";
import { isGoTabConfigured } from "@/lib/gotab/config";
import { createDepositTab } from "@/lib/gotab/rest";
import {
  demoCreateReservation,
  demoUpdateReservation,
} from "@/lib/reservations/demo-store";
import { overlapsExisting } from "@/lib/reservations/availability";
import { generateConfirmationCode } from "@/lib/reservations/codes";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import type { Reservation } from "@/lib/types/reservation";
import { provisionSingaForReservation } from "@/lib/singa/provision";
import { isSingaConfigured } from "@/lib/singa/config";
import { createClient } from "@supabase/supabase-js";

export type BookCheckoutInput = {
  resourceCode: string;
  guestName: string;
  guestEmail: string;
  guestPhone: string;
  partySize: number;
  startsAt: string;
  durationMinutes: number;
};

export type BookCheckoutResult = {
  reservation: Reservation;
  payUrl: string | null;
  singaCode: string | null;
  emailSent: boolean;
  demo: boolean;
};

function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!.trim();
  return createClient(url, key);
}

function resolvePriceCents(
  resource: NonNullable<ReturnType<typeof resourceByCode>>,
  durationMinutes: number,
): number {
  const testCents = Number(process.env.BOOKING_TEST_AMOUNT_CENTS);
  if (testCents > 0) return testCents;
  return Math.round((resource.hourlyRateCents * durationMinutes) / 60);
}

async function persistReservation(
  input: BookCheckoutInput,
  resource: NonNullable<ReturnType<typeof resourceByCode>>,
): Promise<{ reservation: Reservation; demo: boolean }> {
  const endsAt = addMinutes(
    new Date(input.startsAt),
    input.durationMinutes,
  ).toISOString();
  const priceCents = resolvePriceCents(resource, input.durationMinutes);

  if (!isSupabaseConfigured()) {
    const { demoListReservations, demoCreateReservation } = await import(
      "@/lib/reservations/demo-store"
    );
    const dayReservations = demoListReservations(input.startsAt.slice(0, 10));
    if (
      overlapsExisting(
        dayReservations,
        input.resourceCode,
        input.startsAt,
        endsAt,
      )
    ) {
      throw new Error("That time is no longer available");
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
    });
    reservation.priceCents = priceCents;
    reservation.paymentStatus = "pending";
    reservation.status = "pending_payment";
    return { reservation, demo: true };
  }

  const supabase = adminClient();
  const { data: existingRows } = await supabase
    .from("reservations")
    .select("*")
    .eq("resource_code", input.resourceCode)
    .gte("starts_at", `${input.startsAt.slice(0, 10)}T00:00:00.000Z`)
    .lte("starts_at", `${input.startsAt.slice(0, 10)}T23:59:59.999Z`);

  const existing = (existingRows ?? []).map((row) =>
    rowToReservation(row as ReservationRow),
  );
  if (
    overlapsExisting(
      existing,
      input.resourceCode,
      input.startsAt,
      endsAt,
    )
  ) {
    throw new Error("That time is no longer available");
  }

  const confirmationCode = generateConfirmationCode(input.resourceCode);
  const { data, error } = await supabase
    .from("reservations")
    .insert({
      confirmation_code: confirmationCode,
      reservation_token: confirmationCode,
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
    })
    .select("*")
    .single();

  if (error) throw new Error(error.message);
  return {
    reservation: rowToReservation(data as ReservationRow),
    demo: false,
  };
}

async function attachGoTabCheckout(
  reservation: Reservation,
  phoneNumber: string,
  demo: boolean,
): Promise<{ payUrl: string | null; reservation: Reservation }> {
  if (!isGoTabConfigured()) {
    return { payUrl: null, reservation };
  }

  const tab = await createDepositTab(
    reservation,
    reservation.priceCents,
    phoneNumber,
  );

  if (!tab.href) {
    throw new Error("GoTab did not return a payment link");
  }

  const patch = {
    gotabTabUuid: tab.tabUuid ?? null,
    gotabDepositTabUuid: tab.tabUuid ?? null,
    gotabReference: tab.tabUuid ?? null,
    gotabSyncStatus: "checkout_created",
  };

  if (demo) {
    const updated = demoUpdateReservation(reservation.id, patch);
    return { payUrl: tab.href, reservation: updated ?? reservation };
  }

  const supabase = adminClient();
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
    payUrl: tab.href,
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

  if (resource.bookingType === "karaoke" && !isSingaConfigured()) {
    throw new Error(
      "Karaoke bookings require Singa credentials (SINGA_USERNAME, SINGA_PASSWORD)",
    );
  }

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
  );

  let singaCode: string | null = null;
  if (resource.bookingType === "karaoke") {
    const singa = await provisionSingaForReservation(withTab);
    singaCode = singa?.session.sessionCode ?? null;
  }

  const emailResult = await sendBookingConfirmationEmail({
    reservation: withTab,
    payUrl: payUrl ?? undefined,
    singaCode,
  });

  return {
    reservation: withTab,
    payUrl,
    singaCode,
    emailSent: emailResult.sent,
    demo,
  };
}
