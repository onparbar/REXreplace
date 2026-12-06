import "server-only";

import { getImportedSchedule } from "@/lib/entertainment-schedule/client";
import { RoomStartBufferConflictError, roomStartBufferConflicts, roomStartReviewKey } from "./room-start-buffer";
import { listRoomCleaningAlerts } from "@/lib/room-cleaning";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { fetchReservationsForVenueDay } from "@/lib/supabase/reservation-queries";
import type { Reservation } from "@/lib/types/reservation";
import { createSingaDeviceSession } from "@/lib/singa/client";
import { resolveSingaDeviceForRoom } from "@/lib/singa/session";
import { staffEarlyStartPlan } from "./staff-early-start-plan";

export async function startStaffReservationEarly(
  reservation: Reservation,
  expectedUpdatedAt: string,
  employeeName: string,
  approval?: { reviewedConflictsKey: string; roomReadyConfirmed: true },
): Promise<Reservation> {
  if (!isSupabaseConfigured()) throw new Error("Staff early starts require the connected reservation database");
  if (!expectedUpdatedAt || expectedUpdatedAt !== reservation.updatedAt) throw new Error("This booking changed. Refresh before starting it early.");
  const plan = staffEarlyStartPlan(reservation);
  if ((await listRoomCleaningAlerts()).some(alert => alert.resourceCode === reservation.resourceCode)) {
    throw new Error("Mark this room cleaned before starting it early");
  }
  const local = await fetchReservationsForVenueDay(plan.day);
  const imported = await getImportedSchedule(plan.day, plan.day, { requireFresh: true });
  // Keep the original window reserved until Singa confirms the earlier timer.
  const conflicts = roomStartBufferConflicts([...local, ...imported.reservations].filter(r => r.id !== reservation.id),
    reservation.resourceCode, plan.startsAt, reservation.endsAt);
  if (conflicts.length && (!approval?.roomReadyConfirmed || approval.reviewedConflictsKey !== roomStartReviewKey(conflicts))) {
    throw new RoomStartBufferConflictError(conflicts, plan.startsAt, plan.endsAt);
  }
  const db = createAdminClient();
  const claim = await db.rpc("claim_staff_early_start_reviewed", {
    p_reservation_id: reservation.id, p_expected_updated_at: expectedUpdatedAt, p_employee_name: employeeName,
    p_reviewed_conflicts: conflicts,
  });
  if (claim.error || !claim.data) {
    const reason = claim.error?.message ?? "";
    if (reason.includes("room_needs_cleaning")) throw new Error("Mark this room cleaned on the staff dashboard before starting it early.");
    if (reason.includes("room_start_in_progress")) throw new Error("This room is already running or a start/transfer needs verification. Refresh the Room Deck before trying again.");
    if (reason.includes("payment_adjustment_in_progress")) throw new Error("An extension or reservation-change payment is still pending. Resolve that checkout before moving this booking earlier.");
    if (reason.includes("reservation_changed")) throw new Error("This booking changed. Refresh it and review the new times before starting early.");
    throw new Error(`Could not claim this early start. Refresh and check the room's cleaning, booking, or pending adjustment status. ${claim.error?.message ?? ""}`);
  }
  const id = String(claim.data.id);
  let remoteAttempted = false;
  try {
    const device = await resolveSingaDeviceForRoom(reservation.resourceCode, { earlyStartId: id });
    if (device.session && device.session.is_active !== false && Date.parse(device.session.expires_at) > Date.now()) {
      throw new Error("This room is already running in Singa. Verify the current guest before starting another timer.");
    }
    staffEarlyStartPlan(reservation);
    remoteAttempted = true;
    const session = await createSingaDeviceSession(device.id, plan.durationMinutes);
    const tracked = await db.from("staff_early_starts").update({ remote_session_id: String(session.id) }).eq("id", id);
    if (tracked.error) throw new Error("Could not record the Singa timer");
    const finish = () => db.rpc("finish_staff_early_start", {
      p_claim_id: id, p_remote_session_id: String(session.id), p_expires_at: session.expires_at,
    });
    let result = await finish();
    if (result.error || !result.data) result = await finish();
    if (result.error || !result.data) throw new Error("Could not confirm the new booking times");
    return rowToReservation(result.data as ReservationRow);
  } catch (error) {
    const state = await db.from("staff_early_starts").update({
      state: remoteAttempted ? "recovery_required" : "failed", finished_at: new Date().toISOString(),
    }).eq("id", id).eq("state", "claimed");
    if (remoteAttempted || state.error) {
      throw new Error(`Early start needs staff verification in Singa. Do not retry starting the room. Reference: ${id}`);
    }
    throw error;
  }
}
