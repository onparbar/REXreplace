import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { CHECKOUT_HOLD_MINUTES } from "@/lib/reservations/availability";
import type { ReservationRow } from "@/lib/reservations/map";

export class ReservationWriteConflictError extends Error {
  constructor() {
    super("That time was just booked by someone else, including the 20-minute room reset");
  }
}

type ReservationInsert = Record<string, unknown>;

async function releaseExpiredCheckoutHolds(
  supabase: SupabaseClient,
): Promise<void> {
  const cutoff = new Date(
    Date.now() - CHECKOUT_HOLD_MINUTES * 60_000,
  ).toISOString();
  const { error } = await supabase
    .from("reservations")
    .update({
      status: "cancelled",
      gotab_sync_status: "checkout_hold_expired",
    })
    .eq("status", "pending_payment")
    .eq("payment_status", "pending")
    .lt("created_at", cutoff);
  if (error) throwWriteError(error);
}

function isMissingFunction(error: { code?: string; message?: string }): boolean {
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    Boolean(error.message?.includes("Could not find the function"))
  );
}

function throwWriteError(error: { code?: string; message: string }): never {
  if (error.code === "23P01" || error.message.includes("reservation_conflict")) {
    throw new ReservationWriteConflictError();
  }
  throw new Error(error.message);
}

export async function insertReservationAtomically(
  supabase: SupabaseClient,
  reservation: ReservationInsert,
  excludeReservationId?: string,
): Promise<ReservationRow> {
  await releaseExpiredCheckoutHolds(supabase);
  const rpc = await supabase.rpc("create_reservation_if_available", {
    p_reservation: reservation,
    p_exclude_reservation_id: excludeReservationId ?? null,
  });
  if (!rpc.error) return rpc.data as ReservationRow;
  if (!isMissingFunction(rpc.error)) throwWriteError(rpc.error);

  const fallback = await supabase
    .from("reservations")
    .insert(reservation)
    .select("*")
    .single();
  if (fallback.error) throwWriteError(fallback.error);
  return fallback.data as ReservationRow;
}

export async function moveReservationAtomically(
  supabase: SupabaseClient,
  input: {
    reservationId: string;
    confirmationCode: string;
    resourceCode: string;
    bookingType: string;
    startsAt: string;
    endsAt: string;
    durationMinutes: number;
    priceCents: number;
    gotabSyncStatus: string;
  },
): Promise<ReservationRow> {
  await releaseExpiredCheckoutHolds(supabase);
  const rpc = await supabase.rpc("move_reservation_if_available", {
    p_reservation_id: input.reservationId,
    p_confirmation_code: input.confirmationCode,
    p_resource_code: input.resourceCode,
    p_booking_type: input.bookingType,
    p_starts_at: input.startsAt,
    p_ends_at: input.endsAt,
    p_duration_minutes: input.durationMinutes,
    p_price_cents: input.priceCents,
    p_gotab_sync_status: input.gotabSyncStatus,
  });
  if (!rpc.error) return rpc.data as ReservationRow;
  if (!isMissingFunction(rpc.error)) throwWriteError(rpc.error);

  const fallback = await supabase
    .from("reservations")
    .update({
      confirmation_code: input.confirmationCode,
      resource_code: input.resourceCode,
      booking_type: input.bookingType,
      starts_at: input.startsAt,
      ends_at: input.endsAt,
      duration_minutes: input.durationMinutes,
      price_cents: input.priceCents,
      gotab_sync_status: input.gotabSyncStatus,
    })
    .eq("id", input.reservationId)
    .select("*")
    .single();
  if (fallback.error) throwWriteError(fallback.error);
  return fallback.data as ReservationRow;
}

export async function finalizePaidReplacementAtomically(
  supabase: SupabaseClient,
  replacementId: string,
  previousId: string,
  note: string,
): Promise<ReservationRow> {
  const rpc = await supabase.rpc("finalize_paid_reservation_replacement", {
    p_replacement_id: replacementId,
    p_previous_id: previousId,
    p_note: note,
  });
  if (!rpc.error) return rpc.data as ReservationRow;
  if (!isMissingFunction(rpc.error)) throwWriteError(rpc.error);

  const deletion = await supabase.from("reservations").delete().eq("id", previousId);
  if (deletion.error) throwWriteError(deletion.error);
  const fallback = await supabase
    .from("reservations")
    .update({ notes: note, gotab_sync_status: "modification_paid" })
    .eq("id", replacementId)
    .select("*")
    .single();
  if (fallback.error) throwWriteError(fallback.error);
  return fallback.data as ReservationRow;
}
