import "server-only";

import { addMinutes, differenceInMinutes, parseISO } from "date-fns";
import { assertKaraokeEndTime } from "@/lib/reservations/venue-hours";
import {
  demoGetReservation,
  demoListSinga,
  demoUpdateReservation,
} from "@/lib/reservations/demo-store";
import {
  completedKioskExtensionNote,
  encodePendingKioskExtension,
  type PendingKioskExtensionMetadata,
} from "@/lib/reservations/kiosk-extension-metadata";
import {
  rowToReservation,
  rowToSinga,
  type ReservationRow,
  type SingaRow,
} from "@/lib/reservations/map";
import { setStaffSingaSessionExpiration } from "@/lib/singa/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import type { Reservation, SingaSession } from "@/lib/types/reservation";

async function loadReservation(id: string): Promise<Reservation | null> {
  if (!isSupabaseConfigured()) return demoGetReservation(id);
  const { data, error } = await createAdminClient()
    .from("reservations")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? rowToReservation(data as ReservationRow) : null;
}

async function loadSourceSession(
  sourceReservationId: string,
  sessionId: string,
): Promise<SingaSession | null> {
  if (!isSupabaseConfigured()) {
    return (
      demoListSinga(sourceReservationId).find(
        (session) => session.id === sessionId,
      ) ?? null
    );
  }
  const { data, error } = await createAdminClient()
    .from("singa_sessions")
    .select("*")
    .eq("id", sessionId)
    .eq("reservation_id", sourceReservationId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? rowToSinga(data as SingaRow) : null;
}

async function savePendingTarget(
  extension: Reservation,
  metadata: PendingKioskExtensionMetadata,
  targetSingaExpiresAt: string,
): Promise<PendingKioskExtensionMetadata> {
  const next = { ...metadata, targetSingaExpiresAt };
  const notes = encodePendingKioskExtension(next);
  if (!isSupabaseConfigured()) {
    demoUpdateReservation(extension.id, { notes });
    return next;
  }

  const { error } = await createAdminClient()
    .from("reservations")
    .update({ notes })
    .eq("id", extension.id);
  if (error) throw new Error(error.message);
  return next;
}

async function extendSourceReservation(
  source: Reservation,
  extension: Reservation,
  targetEndsAt: string,
): Promise<Reservation> {
  if (source.resourceCode !== extension.resourceCode) {
    throw new Error("The paid extension does not match the active room");
  }
  if (parseISO(source.endsAt) >= parseISO(targetEndsAt)) return source;
  if (parseISO(extension.startsAt) < parseISO(source.endsAt)) {
    throw new Error(
      "The active booking changed while the extension was awaiting payment",
    );
  }

  const endsAt = targetEndsAt;
  const durationMinutes = differenceInMinutes(
    parseISO(endsAt),
    parseISO(source.startsAt),
  );
  const patch = {
    endsAt,
    durationMinutes,
    gotabSyncStatus: `kiosk_extension:${extension.id}`,
  };
  if (!isSupabaseConfigured()) {
    return demoUpdateReservation(source.id, patch) ?? source;
  }

  const { data, error } = await createAdminClient()
    .from("reservations")
    .update({
      ends_at: endsAt,
      duration_minutes: durationMinutes,
      gotab_sync_status: patch.gotabSyncStatus,
    })
    .eq("id", source.id)
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return rowToReservation(data as ReservationRow);
}

async function completeExtensionReservation(
  extension: Reservation,
  sourceReservationId: string,
): Promise<void> {
  const notes = completedKioskExtensionNote(sourceReservationId);
  const patch = {
    status: "completed" as const,
    notes,
    gotabSyncStatus: "kiosk_extension_applied",
  };
  if (!isSupabaseConfigured()) {
    demoUpdateReservation(extension.id, patch);
    return;
  }
  const { error } = await createAdminClient()
    .from("reservations")
    .update({
      status: patch.status,
      notes: patch.notes,
      gotab_sync_status: patch.gotabSyncStatus,
    })
    .eq("id", extension.id);
  if (error) throw new Error(error.message);
}

export async function finalizePaidKioskExtension(
  extension: Reservation,
  metadata: PendingKioskExtensionMetadata,
): Promise<{ source: Reservation; applied: boolean }> {
  const source = await loadReservation(metadata.sourceReservationId);
  if (!source) throw new Error("The original karaoke booking was not found");

  const session = await loadSourceSession(source.id, metadata.sourceSessionId);
  if (!session) throw new Error("The active Singa room timer was not found");

  const extensionStartsAt = parseISO(extension.startsAt);
  const sourceEndsAt = parseISO(source.endsAt);
  const sessionExpiresAt = parseISO(session.expiresAt);
  if (
    Number.isNaN(extensionStartsAt.getTime()) ||
    Number.isNaN(sourceEndsAt.getTime()) ||
    Number.isNaN(sessionExpiresAt.getTime())
  ) {
    throw new Error("The paid extension timing is invalid");
  }

  const targetSingaExpiresAt =
    metadata.targetSingaExpiresAt ??
    addMinutes(extensionStartsAt, metadata.durationMinutes).toISOString();
  const target = parseISO(targetSingaExpiresAt);
  assertKaraokeEndTime(source.startsAt, targetSingaExpiresAt);
  const purchasedDurationMs = metadata.durationMinutes * 60_000;
  if (
    Number.isNaN(target.getTime()) ||
    target.getTime() - extensionStartsAt.getTime() !== purchasedDurationMs
  ) {
    throw new Error(
      "The paid extension does not contain the full purchased time",
    );
  }
  const sourceAlreadyApplied = sourceEndsAt.getTime() === target.getTime();
  const sessionAlreadyApplied =
    sessionExpiresAt.getTime() === target.getTime();
  const sourceChanged =
    sourceEndsAt > extensionStartsAt && !sourceAlreadyApplied;
  const sessionChanged =
    sessionExpiresAt > extensionStartsAt && !sessionAlreadyApplied;
  if (sourceChanged || sessionChanged) {
    throw new Error(
      "The active booking changed while the extension was awaiting payment",
    );
  }

  const persistedMetadata = metadata.targetSingaExpiresAt
    ? metadata
    : await savePendingTarget(extension, metadata, targetSingaExpiresAt);

  const updatedSource = await extendSourceReservation(
    source,
    extension,
    targetSingaExpiresAt,
  );
  if (!sessionAlreadyApplied) {
    await setStaffSingaSessionExpiration(
      updatedSource,
      session,
      persistedMetadata.targetSingaExpiresAt!,
      !isSupabaseConfigured(),
    );
  }
  await completeExtensionReservation(extension, source.id);
  return {
    source: updatedSource,
    applied: !(sourceAlreadyApplied && sessionAlreadyApplied),
  };
}
