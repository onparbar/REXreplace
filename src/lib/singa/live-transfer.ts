import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import type { Reservation } from "@/lib/types/reservation";
import { createSingaDeviceSession, deleteSingaTimerSession, updateSingaTimerSession } from "./client";
import { resolveSingaDeviceForRoom } from "./session";

type Transfer = {
  id: string;
  source_room: string;
  target_room: string;
  source_session_code: string;
  ends_at: string;
};

export async function assertRoomNotTransferring(resourceCode: string, earlyStartId?: string): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const { data, error } = await createAdminClient().from("live_room_transfers")
    .select("id").in("state", ["claimed", "recovery_required"])
    .or(`source_room.eq.${resourceCode},target_room.eq.${resourceCode}`).limit(1);
  if (error) throw new Error("Could not verify room transfer status. Refresh and try again.");
  if (data?.length) throw new Error("This room is being transferred. Wait for staff to confirm the transfer before changing its timer.");
  const early = await createAdminClient().from("staff_early_starts").select("id")
    .eq("resource_code", resourceCode).in("state", ["claimed", "recovery_required"]);
  if (early.error) throw new Error("Could not verify room start status. Refresh and try again.");
  if (early.data?.some(claim => claim.id !== earlyStartId)) {
    throw new Error("Staff are verifying an early start for this room. Please wait before starting or changing its timer.");
  }
}

function activeSession(device: Awaited<ReturnType<typeof resolveSingaDeviceForRoom>>) {
  const session = device.session;
  return session && session.is_active !== false && Date.parse(session.expires_at) > Date.now() ? session : null;
}

export async function transferLiveSingaReservation(reservation: Reservation, targetRoom: string): Promise<Reservation> {
  if (!isSupabaseConfigured()) throw new Error("Live room transfers require the connected reservation database");
  const db = createAdminClient();
  const { data, error } = await db.rpc("claim_live_room_transfer", {
    p_reservation_id: reservation.id, p_target_room: targetRoom, p_expected_updated_at: reservation.updatedAt,
  });
  if (error || !data) throw new Error(error?.message ?? "Could not lock this room transfer");
  const transfer = data as Transfer;
  let targetSessionId: string | null = null;
  let uncertainRemoteOutcome = false;
  let sourceStopped = false;
  try {
    const source = await resolveSingaDeviceForRoom(transfer.source_room, { transfer: true });
    const target = await resolveSingaDeviceForRoom(transfer.target_room, { transfer: true });
    const liveSource = activeSession(source);
    if (!liveSource || `STAFF:${liveSource.id}` !== transfer.source_session_code) {
      throw new Error("The original room's live Singa timer changed. Refresh and verify the room before moving it.");
    }
    if (source.id === target.id) throw new Error("These rooms map to the same Singa device; the move was not made");
    if (activeSession(target)) throw new Error("The destination room is already running in Singa");
    const remaining = Math.ceil((Date.parse(transfer.ends_at) - Date.now()) / 60_000);
    if (remaining <= 0) throw new Error("This reservation has ended");

    // Start the destination first so a provider failure never deliberately strands the guest.
    uncertainRemoteOutcome = true;
    const newSession = await createSingaDeviceSession(target.id, remaining);
    targetSessionId = String(newSession.id);
    uncertainRemoteOutcome = false;
    const { error: trackingError } = await db.from("live_room_transfers")
      .update({ target_session_code: `STAFF:${targetSessionId}` }).eq("id", transfer.id);
    if (trackingError) throw new Error("Could not record the destination timer");
    if (Date.parse(newSession.expires_at) !== Date.parse(transfer.ends_at)) {
      const timer = await updateSingaTimerSession(newSession.id, transfer.ends_at);
      if (Date.parse(timer.expires_at) !== Date.parse(transfer.ends_at)) throw new Error("Singa did not confirm the original end time");
    }
    // Re-read before stopping so an unrelated replacement session is never deleted.
    const currentSource = activeSession(await resolveSingaDeviceForRoom(transfer.source_room, { transfer: true }));
    if (!currentSource || String(currentSource.id) !== String(liveSource.id)) throw new Error("The original timer changed during the transfer");
    uncertainRemoteOutcome = true;
    await deleteSingaTimerSession(liveSource.id);
    sourceStopped = true;
    uncertainRemoteOutcome = false;
    const { data: updated, error: finishError } = await db.rpc("finish_live_room_transfer", { p_transfer_id: transfer.id });
    if (finishError || !updated) throw new Error("Could not confirm the transferred booking");
    return rowToReservation(updated as ReservationRow);
  } catch (failure) {
    if (sourceStopped) {
      // Finalization is idempotent, including when a successful database response was lost.
      const { data: retried, error: retryError } = await db.rpc("finish_live_room_transfer", { p_transfer_id: transfer.id });
      if (!retryError && retried) return rowToReservation(retried as ReservationRow);
    }
    // A timeout can mean the provider acted but the response was lost. Do not unlock uncertain rooms.
    if (!sourceStopped && !uncertainRemoteOutcome && targetSessionId) {
      try {
        await deleteSingaTimerSession(targetSessionId);
        targetSessionId = null;
      } catch {
        uncertainRemoteOutcome = true;
      }
    }
    const recoveryRequired = sourceStopped || uncertainRemoteOutcome;
    const { error: stateError } = await db.from("live_room_transfers").update({
      state: recoveryRequired ? "recovery_required" : "failed", finished_at: new Date().toISOString(),
    }).eq("id", transfer.id).eq("state", "claimed");
    if (recoveryRequired || stateError) {
      throw new Error(`Room transfer needs staff verification in Singa. Both rooms are locked against further changes. Reference: ${transfer.id}`);
    }
    throw failure;
  }
}
