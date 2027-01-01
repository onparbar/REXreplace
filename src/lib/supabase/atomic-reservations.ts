import { ROOM_CLEANING_MINUTES } from "@/lib/room-cleaning-shared";
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { CHECKOUT_HOLD_MINUTES } from "@/lib/reservations/availability";
import type { ReservationRow } from "@/lib/reservations/map";
import type { RoomStartBufferConflict } from "@/lib/booking/room-start-buffer";

export class ReservationWriteConflictError extends Error {
  constructor() {
    super(`That time was just booked by someone else, including the ${ROOM_CLEANING_MINUTES}-minute room reset`);
  }
}

export class ReservationChangedError extends Error {
  constructor() {
    super("This booking changed, check-in opened, or a payment adjustment is underway. Refresh before editing it.");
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
  if (error.message.includes("reservation_changed")) throw new ReservationChangedError();
  if (error.code === "23P01" || error.message.includes("reservation_conflict")) {
    throw new ReservationWriteConflictError();
  }
  throw new Error(error.message);
}

export async function insertReservationAtomically(
  supabase: SupabaseClient,
  reservation: ReservationInsert,
  excludeReservationId?: string,
  bufferOverride?: { employeeName: string; reason: string; conflicts?: RoomStartBufferConflict[]; eventHostId?: string },
): Promise<ReservationRow> {
  await releaseExpiredCheckoutHolds(supabase);
  if (bufferOverride) {
    const result = await supabase.rpc(bufferOverride.conflicts ? "create_staff_reviewed_room_start" : "create_staff_buffer_override", {
      p_reservation: reservation, p_employee_name: bufferOverride.employeeName, p_reason: bufferOverride.reason,
      ...(bufferOverride.conflicts ? { p_reviewed_conflicts: bufferOverride.conflicts, p_eventhost_id: bufferOverride.eventHostId ?? null } : {}),
    });
    if (result.error) {
      if (isMissingFunction(result.error)) throw new Error("The staff room-start confirmation database update must be installed before using this option");
      throwWriteError(result.error);
    }
    return result.data as ReservationRow;
  }
  const withStaffNotes = Boolean(reservation.staff_notes);
  const rpc = await supabase.rpc(withStaffNotes ? "create_reservation_with_staff_notes" : "create_reservation_if_available", {
    p_reservation: reservation,
    p_exclude_reservation_id: excludeReservationId ?? null,
  });
  if (!rpc.error) return rpc.data as ReservationRow;
  if (withStaffNotes && isMissingFunction(rpc.error)) {
    throw new Error("The staff booking notes database migration is required before saving notes");
  }
  if (!isMissingFunction(rpc.error)) throwWriteError(rpc.error);

  const fallback = await supabase
    .from("reservations")
    .insert(reservation)
    .select("*")
    .single();
  if (fallback.error) throwWriteError(fallback.error);
  return fallback.data as ReservationRow;
}

export async function insertReviewedStaffBlock(
  supabase: SupabaseClient, reservation: ReservationInsert, conflicts: RoomStartBufferConflict[],
): Promise<ReservationRow> {
  const { data, error } = await supabase.rpc("create_staff_reviewed_block", {
    p_reservation: reservation,
    p_reviewed_conflicts: conflicts.map(({ id, startsAt, endsAt, kind, source }) => ({ id, startsAt, endsAt, kind, source })),
  });
  if (error) {
    if (isMissingFunction(error)) throw new Error("Staff conflict approvals require the reviewed block database update.");
    throwWriteError(error);
  }
  return data as ReservationRow;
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
    expectedUpdatedAt?: string;
    staffEdit?: boolean;
  },
): Promise<ReservationRow> {
  await releaseExpiredCheckoutHolds(supabase);
  const rpc = await supabase.rpc(input.expectedUpdatedAt ? "move_reservation_if_available_v2" : "move_reservation_if_available", {
    p_reservation_id: input.reservationId,
    p_confirmation_code: input.confirmationCode,
    p_resource_code: input.resourceCode,
    p_booking_type: input.bookingType,
    p_starts_at: input.startsAt,
    p_ends_at: input.endsAt,
    p_duration_minutes: input.durationMinutes,
    p_price_cents: input.priceCents,
    p_gotab_sync_status: input.gotabSyncStatus,
    ...(input.expectedUpdatedAt ? { p_expected_updated_at: input.expectedUpdatedAt, p_staff_edit: input.staffEdit === true } : {}),
  });
  if (!rpc.error) return rpc.data as ReservationRow;
  if (input.expectedUpdatedAt && isMissingFunction(rpc.error)) {
    throw new Error("The safe reservation-edit database migration is required before editing times");
  }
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
