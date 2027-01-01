import { addMinutes } from "date-fns";
import {
  RESOURCES,
  resourceByCode,
  resourcePublicName,
  staffBookingDurationRange,
} from "@/lib/constants";
import { runCompensatingBatch } from "@/lib/booking/compensating-batch";
import {
  getImportedSchedule,
  mergeImportedReservations,
} from "@/lib/entertainment-schedule/client";
import {
  demoCreateReservation,
  demoDeleteReservation,
  demoGetReservation,
  demoListReservations,
  demoUpdateReservation,
} from "@/lib/reservations/demo-store";
import { CLEANING_BUFFER_MINUTES } from "@/lib/reservations/availability";
import { generateConfirmationCode } from "@/lib/reservations/codes";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { staffBookingNote } from "@/lib/reservations/staff-attribution";
import { venueDayQueryBounds } from "@/lib/supabase/reservation-queries";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { insertReservationAtomically, insertReviewedStaffBlock } from "@/lib/supabase/atomic-reservations";
import { startStaffSingaSession } from "@/lib/singa/session";
import type { Reservation, SingaSession } from "@/lib/types/reservation";
import { operatingDayInVenue } from "@/lib/venue-time";
import { staffBookingTotalCents } from "@/lib/pricing";
import { getVenuePricingSnapshot } from "@/lib/pricing-config-store";
import { assertKaraokeEndTime } from "@/lib/reservations/venue-hours";
import { normalizeStaffNotes } from "@/lib/reservations/staff-notes";
import { assertRoomStartAvailable, roomStartBufferConflicts, roomStartReviewKey, type RoomStartBufferConflict } from "./room-start-buffer";
import { listRoomCleaningAlerts } from "@/lib/room-cleaning";

export type StaffWalkInInput = {
  resourceCode: string;
  guestName: string;
  guestEmail?: string;
  guestPhone?: string;
  partySize: number;
  startsAt?: string;
  durationMinutes: number;
  markPaid?: boolean;
  payAtVenue?: boolean;
  allowShortDuration?: boolean;
  vipBookingKind?: Reservation["vipBookingKind"];
  vipAddon?: Reservation["vipAddon"];
  singaMode?: "none" | "staff_timer";
  staffBookingKind?: "paid_block" | "event";
  enteredByEmployeeName?: string;
  staffNotes?: string | null;
  reviewedBlockKey?: string;
  bufferOverride?: { employeeName: string; reason: string; reviewedConflictsKey?: string };
  eventHostReservationId?: string;
  eventHostSource?: Reservation;
  refuseActiveRoom?: boolean;
};

export type StaffWalkInResult = {
  reservation: Reservation;
  singaCode: string | null;
  singaSession: SingaSession | null;
  singaError: string | null;
  demo: boolean;
};

export type StaffWalkInBatchInput = Omit<
  StaffWalkInInput,
  "resourceCode" | "singaMode"
> & {
  resourceCodes: string[];
};

type ValidatedStaffWalkIn = {
  partySize: number;
  durationMinutes: number;
};

export function normalizeStaffWalkInResourceCodes(
  resourceCodes: string[],
): string[] {
  return [
    ...new Set(
      resourceCodes
        .map((code) => code.trim())
        .filter((code) => code.length > 0),
    ),
  ];
}

export function validateStaffWalkInInput(
  input: StaffWalkInInput,
): ValidatedStaffWalkIn {
  const resource = resourceByCode(input.resourceCode);
  if (!resource) throw new Error("Unknown room");

  if (input.bufferOverride && (resource.bookingType !== "karaoke" || input.singaMode !== "staff_timer" ||
    input.bufferOverride.reason.trim().length < 5 || input.bufferOverride.reason.length > 300 || input.bufferOverride.employeeName.trim().length < 2)) {
    throw new Error("A buffer override is only allowed for an authorized staff room start");
  }

  const partySize = Number(input.partySize) || 1;
  const durationMinutes = Number(input.durationMinutes);

  if (!input.guestName?.trim()) {
    throw new Error("Guest name is required");
  }
  normalizeStaffNotes(input.staffNotes);
  if (
    input.enteredByEmployeeName !== undefined &&
    (input.enteredByEmployeeName.trim().length < 2 ||
      input.enteredByEmployeeName.trim().length > 100)
  ) {
    throw new Error("Verified employee name is invalid");
  }
  if (!durationMinutes) {
    throw new Error("Duration is required");
  }
  if (input.payAtVenue || input.markPaid !== true) {
    throw new Error(
      "Confirm that payment was received before adding a staff booking",
    );
  }
  if (
    input.staffBookingKind &&
    !["paid_block", "event"].includes(input.staffBookingKind)
  ) {
    throw new Error("Unknown staff booking type");
  }
  if (
    input.staffBookingKind === "event" &&
    input.singaMode === "staff_timer" && !input.eventHostSource
  ) {
    throw new Error("Event bookings cannot start a karaoke room automatically");
  }
  if (partySize > resource.capacityMax || partySize < resource.capacityMin) {
    throw new Error(
      `Party size must be ${resource.capacityMin}–${resource.capacityMax}`,
    );
  }

  const allowShortDuration =
    input.allowShortDuration === true &&
    resource.bookingType === "karaoke" &&
    input.singaMode === "staff_timer";
  const durationRange = staffBookingDurationRange(resource);
  const customEvent = input.staffBookingKind === "event" && input.singaMode !== "staff_timer";
  const minDurationMinutes = customEvent ? 5 : allowShortDuration
    ? 5
    : durationRange.minHours * 60;
  const maxDurationMinutes = customEvent ? 1440 : input.eventHostSource ? 360 : durationRange.maxHours * 60;
  if (
    !Number.isInteger(durationMinutes) ||
    durationMinutes < minDurationMinutes ||
    durationMinutes > maxDurationMinutes ||
    (!customEvent && !allowShortDuration && durationMinutes % 60 !== 0)
  ) {
    const minLabel = allowShortDuration
      ? "5 minutes"
      : `${durationRange.minHours} hours`;
    if (customEvent) throw new Error("Event blocks must be between 5 minutes and 24 hours, in whole minutes");
    throw new Error(
      `Duration must be in full hours between ${minLabel} and ${durationRange.maxHours} hours`,
    );
  }

  if (resource.bookingType === "vip") {
    if (!input.vipBookingKind || !["event", "walk_in"].includes(input.vipBookingKind)) {
      throw new Error("VIP staff bookings require a booking type");
    }
    const expectedVipKind =
      input.staffBookingKind === "event" ? "event" : "walk_in";
    if (input.vipBookingKind !== expectedVipKind) {
      throw new Error(
        expectedVipKind === "event"
          ? "VIP event bookings must be marked as an event"
          : "Paid VIP blocks must use the configured minimum package",
      );
    }
    if (input.vipAddon) {
      throw new Error(
        "VIP staff bookings use the configured minimum package without a separate add-on choice",
      );
    }
  }

  return { partySize, durationMinutes };
}

export class StaffBlockConflictError extends Error {
  constructor(public conflicts: RoomStartBufferConflict[], public reviewKey: string) {
    super(`One or more spaces are already booked or need a ${CLEANING_BUFFER_MINUTES}-minute reset.`);
  }
}

// Review all selected spaces before writing the first block. Only the server's
// freshly loaded conflicts, never client-supplied rows, can reach the override RPC.
async function reviewScheduledBlocks(
  inputs: StaffWalkInInput[], startsAt: string, endsAt: string, imported: Reservation[],
) {
  const byRoom = new Map<string, RoomStartBufferConflict[]>();
  const grouped = await Promise.all(inputs.map(async ({ resourceCode }) => {
    let local: Reservation[];
    if (isSupabaseConfigured()) {
      const { data, error } = await createAdminClient().from("reservations").select("*")
        .eq("resource_code", resourceCode)
        .gte("ends_at", addMinutes(new Date(startsAt), -CLEANING_BUFFER_MINUTES).toISOString())
        .lte("starts_at", addMinutes(new Date(endsAt), CLEANING_BUFFER_MINUTES).toISOString());
      if (error) throw new Error("Could not verify the schedule. Refresh before saving a block.");
      local = (data ?? []).map(row => rowToReservation(row as ReservationRow));
    } else {
      local = demoListReservations();
    }
    const existing = mergeImportedReservations(local, imported);
    const conflicts = roomStartBufferConflicts(existing, resourceCode, startsAt, endsAt);
    if (local.some(row => row.status === "pending_payment" && conflicts.some(c => c.id === row.id))) {
      throw new Error("A guest checkout is holding this time. Wait for it to finish or expire before retrying.");
    }
    byRoom.set(resourceCode, conflicts);
    return conflicts;
  }));
  const conflicts = grouped.flat();
  const first = inputs[0];
  if (!conflicts.length) {
    if (first.reviewedBlockKey) throw new Error("The schedule changed. Review the block and save again.");
    return byRoom;
  }
  const snapshot = JSON.stringify([
    inputs.map(i => i.resourceCode), startsAt, endsAt, first.staffBookingKind,
    first.enteredByEmployeeName, first.guestName, grouped.map(roomStartReviewKey),
  ]);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(snapshot));
  const key = Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
  if (!first.enteredByEmployeeName || first.reviewedBlockKey !== key) {
    throw new StaffBlockConflictError(conflicts, key);
  }
  return byRoom;
}

async function persistWalkInReservation(
  input: StaffWalkInInput,
  importedReservations?: Reservation[],
  batchReview?: Map<string, RoomStartBufferConflict[]>,
): Promise<{ reservation: Reservation; demo: boolean }> {
  const resource = resourceByCode(input.resourceCode);
  if (!resource) throw new Error("Unknown room");

  const startsAt = input.startsAt ?? new Date().toISOString();
  const endsAt = addMinutes(new Date(startsAt), input.durationMinutes).toISOString();
  if (resource.bookingType === "karaoke" && input.staffBookingKind !== "event") {
    assertKaraokeEndTime(startsAt, endsAt);
  }
  const eventBooking = input.staffBookingKind === "event";
  const venueDay = operatingDayInVenue(startsAt);
  const pricing = (await getVenuePricingSnapshot()).config;
  const priceCents = eventBooking
    ? 0
    : staffBookingTotalCents(
        resource,
        venueDay,
        input.durationMinutes / 60,
        pricing,
      );
  const paymentStatus = "paid";
  const status = "confirmed";
  let staffNote = staffBookingNote(
    eventBooking ? "Event booking (staff)" : "Walk-in (staff)",
    input.enteredByEmployeeName,
  );
  if (input.bufferOverride) {
    if ((await listRoomCleaningAlerts()).some(alert => alert.resourceCode === input.resourceCode)) {
      throw new Error("Mark this room cleaned before overriding its reset buffer");
    }
    staffNote += `\nBUFFER_START_OVERRIDE: ${JSON.stringify(input.bufferOverride)}`;
  }
  const staffSyncStatus = eventBooking
    ? "staff_event_booking"
    : "staff_payment_confirmed";
  if (input.eventHostSource) staffNote += `\nEVENTHOST_ROOM_START:${input.eventHostSource.id}`;
  const imported =
    importedReservations ??
    (await getImportedSchedule(venueDay, operatingDayInVenue(endsAt), { requireFresh: true })).reservations;

  let reviewedConflicts: RoomStartBufferConflict[] = [];
  const reviewStart = input.eventHostSource ? new Date().toISOString() : startsAt;
  const blockConflicts = input.singaMode === "staff_timer" ? [] :
    (batchReview ?? await reviewScheduledBlocks([input], startsAt, endsAt, imported)).get(input.resourceCode) ?? [];
  if (!isSupabaseConfigured()) {
    if (input.singaMode === "staff_timer") {
      const existing = mergeImportedReservations(demoListReservations(venueDay), imported);
      assertRoomStartAvailable(existing, input.resourceCode, reviewStart, endsAt, Boolean(input.bufferOverride), input.bufferOverride?.reviewedConflictsKey);
    }

    const created = demoCreateReservation({
      resourceCode: input.resourceCode,
      guestName: input.guestName,
      guestEmail: input.guestEmail,
      guestPhone: input.guestPhone,
      partySize: input.partySize,
      startsAt,
      durationMinutes: input.durationMinutes,
      priceCents,
      markPaid: paymentStatus === "paid",
      status,
      paymentStatus,
      notes: staffNote,
      staffNotes: normalizeStaffNotes(input.staffNotes),
      enteredByEmployeeName: input.enteredByEmployeeName?.trim() || null,
      vipAddon: input.vipAddon ?? null,
      vipBookingKind: input.vipBookingKind ?? null,
    });

    return {
      reservation:
        demoUpdateReservation(created.id, {
          priceCents,
          gotabSyncStatus: staffSyncStatus,
        }) ?? created,
      demo: true,
    };
  }

  const supabase = createAdminClient();
  if (input.singaMode === "staff_timer") {
    const { start, end } = venueDayQueryBounds(venueDay);
    const { data: existingRows, error } = await supabase.from("reservations").select("*")
      .eq("resource_code", input.resourceCode).gte("starts_at", start).lte("starts_at", end);
    if (error) throw new Error("Could not verify the schedule. Refresh before starting.");
    const existing = mergeImportedReservations(
      (existingRows ?? []).map((row) => rowToReservation(row as ReservationRow)), imported,
    );
    reviewedConflicts = assertRoomStartAvailable(existing, input.resourceCode, reviewStart, endsAt, Boolean(input.bufferOverride), input.bufferOverride?.reviewedConflictsKey);
  }

  const confirmationCode = generateConfirmationCode(input.resourceCode);
  const record = {
      confirmation_code: confirmationCode,
      reservation_token: confirmationCode,
      resource_code: input.resourceCode,
      booking_type: resource.bookingType,
      guest_name: input.guestName,
      guest_email: input.guestEmail ?? null,
      guest_phone: input.guestPhone ?? null,
      party_size: input.partySize,
      starts_at: startsAt,
      ends_at: endsAt,
      duration_minutes: input.durationMinutes,
      price_cents: priceCents,
      payment_status: paymentStatus,
      status,
      notes: staffNote,
      staff_notes: normalizeStaffNotes(input.staffNotes),
      entered_by_employee_name:
        input.enteredByEmployeeName?.trim() || null,
      gotab_sync_status: staffSyncStatus,
      vip_addon: input.vipAddon ?? null,
      vip_booking_kind: input.vipBookingKind ?? null,
    };
  const data = blockConflicts.length
    ? await insertReviewedStaffBlock(supabase, record, blockConflicts)
    : await insertReservationAtomically(supabase, record, undefined, input.bufferOverride ? { ...input.bufferOverride, conflicts: reviewedConflicts, eventHostId: input.eventHostSource?.id } : undefined);
  return {
    reservation: rowToReservation(data),
    demo: false,
  };
}

async function reservationAfterSingaAction(
  reservation: Reservation,
  demo: boolean,
): Promise<Reservation> {
  const fallback: Reservation = { ...reservation, status: "checked_in" };

  try {
    if (demo) return demoGetReservation(reservation.id) ?? fallback;

    const supabase = createAdminClient();
    const { data, error } = await supabase
      .from("reservations")
      .select("*")
      .eq("id", reservation.id)
      .maybeSingle();

    if (error) return fallback;
    return data ? rowToReservation(data as ReservationRow) : fallback;
  } catch {
    return fallback;
  }
}

async function createStaffWalkInWithSchedule(
  input: StaffWalkInInput,
  importedReservations?: Reservation[],
  batchReview?: Map<string, RoomStartBufferConflict[]>,
): Promise<StaffWalkInResult> {
  const resource = resourceByCode(input.resourceCode);
  if (!resource) throw new Error("Unknown room");

  if (input.eventHostReservationId) {
    if (input.singaMode !== "staff_timer" || resource.bookingType !== "karaoke") throw new Error("Choose a karaoke event to start");
    const day = operatingDayInVenue(new Date().toISOString());
    importedReservations = (await getImportedSchedule(day, day, { requireFresh: true })).reservations;
    const source = importedReservations.find(r => r.id === input.eventHostReservationId && r.resourceCode === input.resourceCode);
    if (!source || Date.parse(source.startsAt) > Date.now() || Date.parse(source.endsAt) < Date.now() + 5 * 60_000) {
      throw new Error("This EventHost room is not currently within its reserved time or has less than 5 minutes left");
    }
    input = { ...input, eventHostSource: source, guestName: source.guestName, staffBookingKind: "event",
      startsAt: source.startsAt, durationMinutes: source.durationMinutes };
  }

  const { partySize, durationMinutes } = validateStaffWalkInInput(input);

  const { reservation, demo } = await persistWalkInReservation({
    ...input,
    guestName: input.guestName.trim(),
    partySize,
    durationMinutes,
  }, importedReservations, batchReview);

  if (resource.bookingType === "vip") {
    return {
      reservation,
      singaCode: null,
      singaSession: null,
      singaError: null,
      demo,
    };
  }

  if (input.singaMode === undefined || input.singaMode === "none") {
    return {
      reservation,
      singaCode: null,
      singaSession: null,
      singaError: null,
      demo,
    };
  }

  if (input.singaMode === "staff_timer") {
    try {
      const { session } = await startStaffSingaSession(
        reservation,
        demo,
        input.eventHostSource ? Math.ceil((Date.parse(input.eventHostSource.endsAt) - Date.now()) / 60_000) : durationMinutes,
        input.bufferOverride || input.refuseActiveRoom ? { durationAlreadyIncludesBuffer: Boolean(input.bufferOverride), refuseActiveRoom: true, exactExpiresAt: input.eventHostSource?.endsAt } : undefined,
      );
      const updated = await reservationAfterSingaAction(reservation, demo);
      await finishReviewedStart(reservation.id, demo, "started");

      return {
        reservation: updated,
        singaCode: null,
        singaSession: session,
        singaError: null,
        demo,
      };
    } catch (e) {
      await finishReviewedStart(reservation.id, demo, "timer_requires_verification");
      return {
        reservation,
        singaCode: null,
        singaSession: null,
        singaError:
          e instanceof Error ? e.message : "Could not start room timer",
        demo,
      };
    }
  }

  return {
    reservation,
    singaCode: null,
    singaSession: null,
    singaError: null,
    demo,
  };
}

async function finishReviewedStart(reservationId: string, demo: boolean, outcome: string) {
  if (demo) return;
  try {
    const { error } = await createAdminClient().from("gotab_webhook_events")
      .update({ processed_at: new Date().toISOString(), processing_error: outcome === "started" ? null : outcome })
      .eq("event_type", "staff_room_start_reviewed").eq("reservation_id", reservationId).is("processed_at", null);
    if (error) console.error("[staff-start] Review completion could not be recorded");
  } catch { console.error("[staff-start] Review completion could not be recorded"); }
}

export async function createStaffWalkIn(
  input: StaffWalkInInput,
): Promise<StaffWalkInResult> {
  return createStaffWalkInWithSchedule(input);
}

async function removeCreatedStaffWalkIn(
  result: StaffWalkInResult,
): Promise<void> {
  if (result.demo) {
    if (!demoDeleteReservation(result.reservation.id)) {
      throw new Error("Created demo block could not be removed");
    }
    return;
  }

  const supabase = createAdminClient();
  const { error } = await supabase
    .from("reservations")
    .delete()
    .eq("id", result.reservation.id);
  if (error) throw new Error(error.message);
}

export async function createStaffWalkInBatch(
  input: StaffWalkInBatchInput,
): Promise<StaffWalkInResult[]> {
  const resourceCodes = normalizeStaffWalkInResourceCodes(input.resourceCodes);
  if (resourceCodes.length === 0) {
    throw new Error("Select at least one room or VIP section");
  }
  if (resourceCodes.length > RESOURCES.length) {
    throw new Error("Too many spaces selected");
  }

  const startsAt = input.startsAt ?? new Date().toISOString();
  const walkIns = resourceCodes.map((resourceCode): StaffWalkInInput => {
    const resource = resourceByCode(resourceCode);
    if (!resource) throw new Error(`Unknown room: ${resourceCode}`);

    return {
      ...input,
      resourceCode,
      startsAt,
      singaMode: "none",
      vipBookingKind:
        resource.bookingType === "vip" ? input.vipBookingKind : undefined,
      vipAddon: resource.bookingType === "vip" ? input.vipAddon : undefined,
    };
  });

  for (const walkIn of walkIns) {
    const resource = resourceByCode(walkIn.resourceCode)!;
    try {
      validateStaffWalkInInput(walkIn);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid booking";
      throw new Error(`${resourcePublicName(resource)}: ${message}`);
    }
  }

  const venueDay = operatingDayInVenue(startsAt);
  const imported = (await getImportedSchedule(venueDay, operatingDayInVenue(addMinutes(new Date(startsAt), input.durationMinutes).toISOString()), { requireFresh: true })).reservations;
  const endsAt = addMinutes(new Date(startsAt), input.durationMinutes).toISOString();
  const review = await reviewScheduledBlocks(walkIns, startsAt, endsAt, imported);

  return runCompensatingBatch(
    walkIns,
    async (walkIn) => {
      const resource = resourceByCode(walkIn.resourceCode)!;
      try {
        return await createStaffWalkInWithSchedule(walkIn, imported, review);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Could not create block";
        throw new Error(`${resourcePublicName(resource)}: ${message}`);
      }
    },
    removeCreatedStaffWalkIn,
  );
}
