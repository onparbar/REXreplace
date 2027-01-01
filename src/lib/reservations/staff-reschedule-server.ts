import { ROOM_CLEANING_MINUTES } from "@/lib/room-cleaning-shared";
import "server-only";

import {
  getImportedSchedule,
  mergeImportedReservations,
} from "@/lib/entertainment-schedule/client";
import {
  overlapsExisting,
  reservationBlocksAvailability,
} from "@/lib/reservations/availability";
import { parsePendingModification } from "@/lib/reservations/modification-metadata";
import {
  demoGetReservation,
  demoListAllReservations,
  demoListReservations,
  demoUpdateReservation,
} from "@/lib/reservations/demo-store";
import {
  buildStaffReschedulePlan,
  isLiveKaraokeTransfer,
  StaffRescheduleValidationError,
  type StaffRescheduleInput,
} from "@/lib/reservations/staff-reschedule";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import {
  moveReservationAtomically,
  ReservationWriteConflictError,
  ReservationChangedError,
} from "@/lib/supabase/atomic-reservations";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { fetchReservationsForVenueDay } from "@/lib/supabase/reservation-queries";
import type { Reservation } from "@/lib/types/reservation";
import { transferLiveSingaReservation } from "@/lib/singa/live-transfer";
import { listRoomCleaningAlerts } from "@/lib/room-cleaning";

export class StaffRescheduleRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

type RescheduleRequest = StaffRescheduleInput & {
  expectedUpdatedAt: string;
};

async function loadReservation(id: string): Promise<Reservation | null> {
  if (!isSupabaseConfigured()) return demoGetReservation(id);

  const { data, error } = await createAdminClient()
    .from("reservations")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new StaffRescheduleRequestError(error.message, 500);
  return data ? rowToReservation(data as ReservationRow) : null;
}

async function loadConflictsForDay(dayIso: string): Promise<Reservation[]> {
  const local = isSupabaseConfigured()
    ? await fetchReservationsForVenueDay(dayIso)
    : demoListReservations(dayIso);

  try {
    const imported = await getImportedSchedule(dayIso, dayIso, {
      requireFresh: true,
    });
    return [...local, ...imported.reservations];
  } catch (error) {
    throw new StaffRescheduleRequestError(
      error instanceof Error
        ? error.message
        : "External room schedule is temporarily unavailable",
      503,
    );
  }
}

async function hasPendingAdjustment(id: string): Promise<boolean> {
  let rows: Reservation[];
  if (!isSupabaseConfigured()) {
    rows = demoListAllReservations();
  } else {
    const { data, error } = await createAdminClient()
      .from("reservations")
      .select("*")
      .eq("status", "pending_payment")
      .like("notes", "CUSTOMER_MODIFICATION:%");
    if (error)
      throw new StaffRescheduleRequestError(
        "Could not verify payment adjustments",
        503,
      );
    rows = ((data as ReservationRow[] | null) ?? []).map(rowToReservation);
  }
  return rows.some(
    (row) =>
      row.status === "pending_payment" &&
      reservationBlocksAvailability(row) &&
      parsePendingModification(row.notes)?.replacesReservationId === id,
  );
}

export async function rescheduleStaffReservation(
  id: string,
  request: RescheduleRequest,
): Promise<Reservation> {
  const reservation = await loadReservation(id);
  if (!reservation) {
    throw new StaffRescheduleRequestError("Reservation not found", 404);
  }
  if (
    !request.expectedUpdatedAt ||
    request.expectedUpdatedAt !== reservation.updatedAt
  ) {
    throw new StaffRescheduleRequestError(
      "This reservation changed after you picked it. Refresh and try again.",
      409,
    );
  }
  if (await hasPendingAdjustment(id)) {
    throw new StaffRescheduleRequestError(
      "A guest payment adjustment is underway. Wait for it to finish before editing this booking.",
      409,
    );
  }

  let plan;
  try {
    plan = buildStaffReschedulePlan(reservation, request);
  } catch (error) {
    if (error instanceof StaffRescheduleValidationError) {
      throw new StaffRescheduleRequestError(error.message, 400);
    }
    throw error;
  }

  if (
    plan.resourceCode === reservation.resourceCode &&
    Date.parse(plan.startsAt) === Date.parse(reservation.startsAt) &&
    Date.parse(plan.endsAt) === Date.parse(reservation.endsAt)
  ) {
    return reservation;
  }

  const existing = await loadConflictsForDay(plan.operatingDay);
  const liveTransfer = isLiveKaraokeTransfer(reservation);
  if (liveTransfer && (await listRoomCleaningAlerts()).some((alert) => alert.resourceCode === plan.resourceCode)) {
    throw new StaffRescheduleRequestError("The destination room needs cleaning. Mark it cleaned before transferring this guest.", 409);
  }
  const proposed = {
    ...reservation,
    resourceCode: plan.resourceCode,
    startsAt: plan.startsAt,
    endsAt: plan.endsAt,
  };
  const reconciled = mergeImportedReservations(
    [
      ...existing.filter(
        (row) => !row.id.startsWith("tripleseat-") && row.id !== reservation.id,
      ),
      proposed,
    ],
    existing.filter((row) => row.id.startsWith("tripleseat-")),
  );
  if (
    overlapsExisting(
      reconciled,
      plan.resourceCode,
      liveTransfer ? new Date().toISOString() : plan.startsAt,
      plan.endsAt,
      reservation.id,
    )
  ) {
    throw new StaffRescheduleRequestError(
      `That move conflicts with another reservation or its ${ROOM_CLEANING_MINUTES}-minute room reset`,
      409,
    );
  }

  if (liveTransfer) {
    try {
      return await transferLiveSingaReservation(reservation, plan.resourceCode);
    } catch (error) {
      throw new StaffRescheduleRequestError(error instanceof Error ? error.message : "Could not transfer the live room", 409);
    }
  }

  if (!isSupabaseConfigured()) {
    const latest = demoGetReservation(id);
    if (!latest || latest.updatedAt !== request.expectedUpdatedAt)
      throw new StaffRescheduleRequestError(
        "This reservation changed. Refresh and try again.",
        409,
      );
    try {
      buildStaffReschedulePlan(latest, request);
    } catch (error) {
      throw new StaffRescheduleRequestError(
        error instanceof Error
          ? error.message
          : "Booking can no longer be edited",
        409,
      );
    }
    const updated = demoUpdateReservation(reservation.id, {
      resourceCode: plan.resourceCode,
      resourceName: plan.resource.name,
      bookingType: plan.resource.bookingType,
      startsAt: plan.startsAt,
      endsAt: plan.endsAt,
      durationMinutes: plan.durationMinutes,
      gotabSyncStatus: reservation.gotabSyncStatus ?? "modified_by_staff_drag",
    });
    if (!updated) {
      throw new StaffRescheduleRequestError("Reservation not found", 404);
    }
    return updated;
  }

  try {
    const row = await moveReservationAtomically(createAdminClient(), {
      reservationId: reservation.id,
      confirmationCode: reservation.confirmationCode,
      resourceCode: plan.resourceCode,
      bookingType: plan.resource.bookingType,
      startsAt: plan.startsAt,
      endsAt: plan.endsAt,
      durationMinutes: plan.durationMinutes,
      priceCents: reservation.priceCents,
      gotabSyncStatus: reservation.gotabSyncStatus ?? "modified_by_staff_drag",
      expectedUpdatedAt: reservation.updatedAt,
      staffEdit: true,
    });
    return rowToReservation(row);
  } catch (error) {
    if (error instanceof ReservationChangedError)
      throw new StaffRescheduleRequestError(error.message, 409);
    if (error instanceof ReservationWriteConflictError) {
      throw new StaffRescheduleRequestError(
        `That move conflicts with another reservation or its ${ROOM_CLEANING_MINUTES}-minute room reset`,
        409,
      );
    }
    throw new StaffRescheduleRequestError(
      error instanceof Error ? error.message : "Could not move reservation",
      500,
    );
  }
}
