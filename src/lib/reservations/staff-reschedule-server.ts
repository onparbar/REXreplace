import "server-only";

import { getImportedSchedule } from "@/lib/entertainment-schedule/client";
import { overlapsExisting } from "@/lib/reservations/availability";
import {
  demoGetReservation,
  demoListReservations,
  demoUpdateReservation,
} from "@/lib/reservations/demo-store";
import {
  buildStaffReschedulePlan,
  StaffRescheduleValidationError,
  type StaffRescheduleInput,
} from "@/lib/reservations/staff-reschedule";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import {
  moveReservationAtomically,
  ReservationWriteConflictError,
} from "@/lib/supabase/atomic-reservations";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { fetchReservationsForVenueDay } from "@/lib/supabase/reservation-queries";
import type { Reservation } from "@/lib/types/reservation";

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
    const imported = await getImportedSchedule(dayIso, dayIso);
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

export async function rescheduleStaffReservation(
  id: string,
  request: RescheduleRequest,
): Promise<Reservation> {
  const reservation = await loadReservation(id);
  if (!reservation) {
    throw new StaffRescheduleRequestError("Reservation not found", 404);
  }
  if (!request.expectedUpdatedAt || request.expectedUpdatedAt !== reservation.updatedAt) {
    throw new StaffRescheduleRequestError(
      "This reservation changed after you picked it. Refresh and try again.",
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
    plan.startsAt === reservation.startsAt
  ) {
    return reservation;
  }

  const existing = await loadConflictsForDay(plan.operatingDay);
  if (
    overlapsExisting(
      existing,
      plan.resourceCode,
      plan.startsAt,
      plan.endsAt,
      reservation.id,
    )
  ) {
    throw new StaffRescheduleRequestError(
      "That move conflicts with another reservation or its 20-minute room reset",
      409,
    );
  }

  if (!isSupabaseConfigured()) {
    const updated = demoUpdateReservation(reservation.id, {
      resourceCode: plan.resourceCode,
      resourceName: plan.resource.name,
      bookingType: plan.resource.bookingType,
      startsAt: plan.startsAt,
      endsAt: plan.endsAt,
      durationMinutes: plan.durationMinutes,
      gotabSyncStatus: "modified_by_staff_drag",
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
      gotabSyncStatus: "modified_by_staff_drag",
    });
    return rowToReservation(row);
  } catch (error) {
    if (error instanceof ReservationWriteConflictError) {
      throw new StaffRescheduleRequestError(
        "That move conflicts with another reservation or its 20-minute room reset",
        409,
      );
    }
    throw new StaffRescheduleRequestError(
      error instanceof Error ? error.message : "Could not move reservation",
      500,
    );
  }
}
