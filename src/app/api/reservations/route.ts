import { ROOM_CLEANING_MINUTES } from "@/lib/room-cleaning-shared";
import { NextRequest, NextResponse } from "next/server";
import { addMinutes } from "date-fns";
import { RESOURCES, resourceByCode } from "@/lib/constants";
import {
  BookingCheckoutInputError,
  BookingCheckoutConflictError,
  bookWithCheckout,
  type BookCheckoutInput,
} from "@/lib/booking/checkout";
import {
  createStaffWalkIn,
  createStaffWalkInBatch,
  StaffBlockConflictError,
  type StaffWalkInInput,
} from "@/lib/booking/staff-walkin";
import { RoomStartBufferConflictError } from "@/lib/booking/room-start-buffer";
import { CompensatingBatchRollbackError } from "@/lib/booking/compensating-batch";
import {
  getImportedSchedule,
  mergeImportedReservations,
} from "@/lib/entertainment-schedule/client";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import {
  fetchReservationsForVenueDay,
  fetchReservationsForVenueRange,
  fetchReservationsCreatedForVenueRange,
  fetchFuturePaidReservations,
  fetchLatestPaidReservation,
  fetchPastPaidReservations,
  venueDayQueryBounds,
} from "@/lib/supabase/reservation-queries";
import { generateConfirmationCode } from "@/lib/reservations/codes";
import {
  demoCreateReservation,
  demoListAllReservations,
  demoListReservations,
  demoListReservationsInRange,
  demoUpdateReservation,
} from "@/lib/reservations/demo-store";
import { overlapsExisting } from "@/lib/reservations/availability";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { operatingDayInVenue, todayInVenue } from "@/lib/venue-time";
import { VipPackageValidationError } from "@/lib/vip-package";
import { requireStaffApi } from "@/lib/staff-request";
import {
  StaffEmployeeRosterConfigurationError,
  verifyStaffEmployeePin,
} from "@/lib/staff-employees";
import { insertReservationAtomically } from "@/lib/supabase/atomic-reservations";
import { readJsonBody } from "@/lib/http-input";
import { consumeRateLimit } from "@/lib/rate-limit";
import {
  filterFutureStaffReservations,
  filterPastStaffReservations,
  MIN_STAFF_SEARCH_LENGTH,
} from "@/lib/reservations/staff-search";
import {
  filterReservationsByHistoryRange,
  latestPaidBooking,
  sortReservationsForHistory,
  type BookingHistoryDateBasis,
} from "@/lib/reservations/history";
import { displayBookingTotalCents } from "@/lib/pricing";
import { getVenuePricingSnapshot } from "@/lib/pricing-config-store";
import { assertKaraokeEndTime } from "@/lib/reservations/venue-hours";

export async function GET(req: NextRequest) {
  const unauthorized = await requireStaffApi(req);
  if (unauthorized) return unauthorized;

  const day = req.nextUrl.searchParams.get("day");
  const from = req.nextUrl.searchParams.get("from")?.slice(0, 10);
  const to = req.nextUrl.searchParams.get("to")?.slice(0, 10);
  const dateBasis: BookingHistoryDateBasis =
    req.nextUrl.searchParams.get("dateBasis") === "created"
      ? "created"
      : "reservation";
  const futureSearchParam = req.nextUrl.searchParams.get("futureSearch");
  const pastSearchParam = req.nextUrl.searchParams.get("pastSearch");
  const dayIso = day?.slice(0, 10) ?? todayInVenue();

  if (futureSearchParam !== null) {
    const futureSearch = futureSearchParam.trim().slice(0, 120);
    if (futureSearch.length < MIN_STAFF_SEARCH_LENGTH) {
      return NextResponse.json(
        { demo: !isSupabaseConfigured(), reservations: [] },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    try {
      const now = new Date();
      const local = !isSupabaseConfigured()
        ? demoListAllReservations()
        : await fetchFuturePaidReservations(now.toISOString());
      return NextResponse.json(
        {
          demo: !isSupabaseConfigured(),
          reservations: filterFutureStaffReservations(
            local,
            futureSearch,
            now,
          ),
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Search failed" },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }
  }

  if (pastSearchParam !== null) {
    const pastSearch = pastSearchParam.trim().slice(0, 120);
    if (pastSearch.length < MIN_STAFF_SEARCH_LENGTH) {
      return NextResponse.json(
        { demo: !isSupabaseConfigured(), reservations: [] },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    try {
      const now = new Date();
      const local = !isSupabaseConfigured()
        ? demoListAllReservations()
        : await fetchPastPaidReservations(now.toISOString());
      return NextResponse.json(
        {
          demo: !isSupabaseConfigured(),
          reservations: filterPastStaffReservations(local, pastSearch, now),
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Search failed" },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }
  }

  if (from && to) {
    try {
      const demo = !isSupabaseConfigured();
      const demoReservations = demo ? demoListAllReservations() : [];
      const [local, latestReservation] = await Promise.all([
        dateBasis === "created"
          ? demo
            ? Promise.resolve(
                sortReservationsForHistory(
                  filterReservationsByHistoryRange(
                    demoReservations,
                    from,
                    to,
                    "created",
                  ),
                  "created",
                ),
              )
            : fetchReservationsCreatedForVenueRange(from, to)
          : demo
            ? Promise.resolve(demoListReservationsInRange(from, to))
            : fetchReservationsForVenueRange(from, to),
        demo
          ? Promise.resolve(latestPaidBooking(demoReservations))
          : fetchLatestPaidReservation(),
      ]);

      if (dateBasis === "created") {
        return NextResponse.json({
          demo,
          reservations: local,
          latestReservation,
        });
      }

      try {
        const schedule = await getImportedSchedule(from, to, {
          forceRefresh: req.nextUrl.searchParams.get("refreshSchedule") === "1",
        });
        return NextResponse.json({
          demo,
          reservations: mergeImportedReservations(local, schedule.reservations),
          latestReservation,
          scheduleHealth: schedule.health,
          scheduleFetchedAt: schedule.fetchedAt,
        }, { headers: { "Cache-Control": "no-store" } });
      } catch {
        return NextResponse.json({
          demo,
          reservations: local,
          latestReservation,
          scheduleHealth: "unavailable",
          scheduleFetchedAt: null,
        }, { headers: { "Cache-Control": "no-store" } });
      }
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Query failed" },
        { status: 503 },
      );
    }
  }

  try {
    const local = !isSupabaseConfigured()
      ? demoListReservations(dayIso)
      : await fetchReservationsForVenueDay(dayIso);
    try {
      const schedule = await getImportedSchedule(dayIso, dayIso, {
        forceRefresh: req.nextUrl.searchParams.get("refreshSchedule") === "1",
      });
      return NextResponse.json({
        demo: !isSupabaseConfigured(),
        reservations: mergeImportedReservations(local, schedule.reservations),
        scheduleHealth: schedule.health,
        scheduleFetchedAt: schedule.fetchedAt,
      }, { headers: { "Cache-Control": "no-store" } });
    } catch {
      return NextResponse.json({
        demo: !isSupabaseConfigured(),
        reservations: local,
        scheduleHealth: "unavailable",
        scheduleFetchedAt: null,
      }, { headers: { "Cache-Control": "no-store" } });
    }
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Query failed" },
      { status: 503 },
    );
  }
}

export async function POST(req: NextRequest) {
  const body = await readJsonBody<{
    resourceCode?: string;
    resourceCodes?: string[];
    guestName?: string;
    guestEmail?: string;
    guestPhone?: string;
    partySize?: number;
    startsAt?: string;
    durationMinutes?: number;
    markPaid?: boolean;
    checkout?: boolean;
    staffWalkIn?: boolean;
    reviewedBlockKey?: string;
    confirmConflictStart?: boolean;
    roomReadyConfirmed?: boolean;
    reviewedConflictsKey?: string;
    payAtVenue?: boolean;
    singaMode?: StaffWalkInInput["singaMode"];
    staffBookingKind?: StaffWalkInInput["staffBookingKind"];
    vipAddon?: string;
    vipPackage?: BookCheckoutInput["vipPackage"];
    partyRoomAddons?: BookCheckoutInput["partyRoomAddons"];
    vipBookingKind?: string;
    sendPaymentLinkSms?: boolean;
    employeePin?: string;
    staffNotes?: string | null;
  }>(req);
  if (!body) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

  if (body.checkout === true && (body.staffWalkIn === true || body.reviewedBlockKey !== undefined ||
    body.confirmConflictStart !== undefined || body.reviewedConflictsKey !== undefined)) {
    return NextResponse.json({ error: "Staff approvals cannot be used at checkout" }, { status: 400 });
  }
  if (body.checkout !== true) {
    const unauthorized = await requireStaffApi(req);
    if (unauthorized) return unauthorized;
  }
  if (body.checkout === true) {
    const rate = consumeRateLimit(req, "public-checkout", 8, 15 * 60_000);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: "Too many checkout attempts. Please wait before trying again." },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
      );
    }
  }

  if (body.staffWalkIn === true) {
    if (body.reviewedBlockKey !== undefined &&
      (typeof body.reviewedBlockKey !== "string" || !/^[a-f0-9]{64}$/.test(body.reviewedBlockKey) || body.singaMode === "staff_timer")) {
      return NextResponse.json({ error: "Review the block again before confirming" }, { status: 400 });
    }
    const requestedResourceCodes = Array.isArray(body.resourceCodes)
      ? body.resourceCodes
          .filter((code): code is string => typeof code === "string")
          .map((code) => code.trim())
          .filter(Boolean)
      : [];
    const resourceCodes = [
      ...new Set(
        requestedResourceCodes.length > 0
          ? requestedResourceCodes
          : body.resourceCode?.trim()
            ? [body.resourceCode.trim()]
            : [],
      ),
    ];
    const resourceCode = resourceCodes[0];
    const guestName = body.guestName?.trim();
    const startNow = body.singaMode === "staff_timer" && resourceCodes.length === 1;
    const startsAt = startNow ? new Date().toISOString() : body.startsAt;
    if (body.confirmConflictStart === true && (!startNow || body.roomReadyConfirmed !== true ||
      typeof body.reviewedConflictsKey !== "string" || body.reviewedConflictsKey.length > 20_000)) {
      return NextResponse.json({ error: "Review the room start again before confirming" }, { status: 400 });
    }
    const durationMinutes = Number(body.durationMinutes);
    const partySize = Number(body.partySize) || 1;

    if (!resourceCode || !guestName || !durationMinutes) {
      return NextResponse.json(
        { error: "Room, guest name, and duration are required" },
        { status: 400 },
      );
    }

    let enteredByEmployeeName: string;
    try {
      const employee = verifyStaffEmployeePin(body.employeePin);
      if (!employee) {
        const rate = consumeRateLimit(
          req,
          "staff-employee-pin-failure",
          8,
          15 * 60_000,
        );
        if (!rate.allowed) {
          return NextResponse.json(
            { error: "Too many incorrect employee PIN attempts. Try again later." },
            {
              status: 429,
              headers: { "Retry-After": String(rate.retryAfterSeconds) },
            },
          );
        }
        return NextResponse.json(
          { error: "Employee PIN not recognized" },
          { status: 403 },
        );
      }
      enteredByEmployeeName = employee.name;
    } catch (error) {
      if (error instanceof StaffEmployeeRosterConfigurationError) {
        return NextResponse.json(
          { error: "Employee PIN verification is temporarily unavailable" },
          { status: 503 },
        );
      }
      throw error;
    }

    try {
      if (resourceCodes.length > 1) {
        const results = await createStaffWalkInBatch({
          reviewedBlockKey: body.reviewedBlockKey,
          resourceCodes,
          guestName,
          guestEmail: body.guestEmail?.trim(),
          guestPhone: body.guestPhone?.trim(),
          partySize,
          startsAt,
          durationMinutes,
          markPaid: body.markPaid,
          payAtVenue: body.payAtVenue,
          staffBookingKind: body.staffBookingKind,
          vipBookingKind:
            body.vipBookingKind as StaffWalkInInput["vipBookingKind"],
          vipAddon: body.vipAddon as StaffWalkInInput["vipAddon"],
          enteredByEmployeeName,
          staffNotes: body.staffNotes,
        });
        return NextResponse.json({
          batch: true,
          reservations: results.map((result) => result.reservation),
          results,
          demo: results.every((result) => result.demo),
          enteredByEmployeeName,
        });
      }

      const result = await createStaffWalkIn({
        reviewedBlockKey: body.reviewedBlockKey,
        refuseActiveRoom: startNow,
        bufferOverride: body.confirmConflictStart === true ? {
          employeeName: enteredByEmployeeName,
          reason: "Staff reviewed the start conflicts and confirmed room readiness",
          reviewedConflictsKey: body.reviewedConflictsKey,
        } : undefined,
        resourceCode,
        guestName,
        guestEmail: body.guestEmail?.trim(),
        guestPhone: body.guestPhone?.trim(),
        partySize,
        startsAt,
        durationMinutes,
        markPaid: body.markPaid,
        payAtVenue: body.payAtVenue,
        singaMode: body.singaMode,
        staffBookingKind: body.staffBookingKind,
        vipBookingKind: body.vipBookingKind as StaffWalkInInput["vipBookingKind"],
        vipAddon: body.vipAddon as StaffWalkInInput["vipAddon"],
        enteredByEmployeeName,
        staffNotes: body.staffNotes,
      });
      return NextResponse.json({ ...result, enteredByEmployeeName });
    } catch (e) {
      if (e instanceof StaffBlockConflictError) {
        return NextResponse.json({ code: "staff_block_conflict", conflicts: e.conflicts, reviewKey: e.reviewKey }, { status: 409 });
      }
      if (e instanceof RoomStartBufferConflictError) {
        return NextResponse.json({ code: "room_start_buffer_conflict", conflicts: e.conflicts,
          startsAt: e.startsAt, endsAt: e.endsAt }, { status: 409 });
      }
      return NextResponse.json(
        { error: e instanceof Error ? e.message : "Walk-in booking failed" },
        {
          status:
            e instanceof CompensatingBatchRollbackError
              ? 500
              : e instanceof Error && e.message.includes("already booked")
                ? 409
                : 400,
        },
      );
    }
  }

  // Public booking flow: create reservation + GoTab pay link + SMS
  if (body.checkout === true) {
    const resourceCode = body.resourceCode?.trim();
    const guestName = body.guestName?.trim();
    const guestEmail = body.guestEmail?.trim();
    const guestPhone = body.guestPhone?.trim();
    const startsAt = body.startsAt;
    const durationMinutes = Number(body.durationMinutes);
    const partySize = Number(body.partySize) || 1;

    if (
      !resourceCode ||
      !guestName ||
      !guestEmail ||
      !guestPhone ||
      !startsAt ||
      !durationMinutes
    ) {
      return NextResponse.json(
        { error: "Name, email, phone, room, date, and duration are required" },
        { status: 400 },
      );
    }

    try {
      const resource = resourceByCode(resourceCode);
      if (resource?.bookingType === "vip" && !body.vipPackage) {
        return NextResponse.json(
          { error: "VIP bookings require a completed food and fun package" },
          { status: 400 },
        );
      }

      const result = await bookWithCheckout({
        resourceCode,
        guestName,
        guestEmail,
        guestPhone,
        partySize,
        startsAt,
        durationMinutes,
        vipPackage: body.vipPackage as BookCheckoutInput["vipPackage"],
        partyRoomAddons: body.partyRoomAddons,
        checkoutOrigin: req.nextUrl.origin,
        sendPaymentLinkSms: body.sendPaymentLinkSms === true,
      });
      return NextResponse.json({
        reservation: result.reservation,
        payUrl: result.payUrl,
        singaCode: result.singaCode,
        smsSent: result.smsSent,
        emailSent: result.emailSent,
        demo: result.demo,
      });
    } catch (e) {
      const isInputError =
        e instanceof BookingCheckoutInputError ||
        e instanceof VipPackageValidationError;
      const isConflict =
        e instanceof BookingCheckoutConflictError ||
        (e instanceof Error && e.message.includes("just booked"));
      return NextResponse.json(
        { error: e instanceof Error ? e.message : "Checkout failed" },
        { status: isConflict ? 409 : isInputError ? 400 : 500 },
      );
    }
  }

  const resourceCode = body.resourceCode?.trim();
  const guestName = body.guestName?.trim();
  const startsAt = body.startsAt;
  const durationMinutes = Number(body.durationMinutes);
  const partySize = Number(body.partySize) || 1;

  if (!resourceCode || !guestName || !startsAt || !durationMinutes) {
    return NextResponse.json(
      { error: "Missing required fields" },
      { status: 400 },
    );
  }

  const resource = resourceByCode(resourceCode);
  if (!resource) {
    return NextResponse.json({ error: "Unknown room" }, { status: 400 });
  }

  if (partySize > resource.capacityMax || partySize < resource.capacityMin) {
    return NextResponse.json(
      { error: `Party size must be ${resource.capacityMin}-${resource.capacityMax}` },
      { status: 400 },
    );
  }

  const hours = durationMinutes / 60;
  if (hours < resource.minHours || hours > resource.maxHours) {
    return NextResponse.json(
      {
        error: `Duration must be between ${resource.minHours} and ${resource.maxHours} hours`,
      },
      { status: 400 },
    );
  }

  const endsAt = addMinutes(new Date(startsAt), durationMinutes).toISOString();
  if (resource.bookingType === "karaoke") {
    try {
      assertKaraokeEndTime(startsAt, endsAt);
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Choose a valid time" },
        { status: 400 },
      );
    }
  }
  const venueDay = operatingDayInVenue(startsAt);
  const pricing = (await getVenuePricingSnapshot()).config;
  const priceCents = displayBookingTotalCents(
    resource,
    venueDay,
    durationMinutes / 60,
    pricing,
  );
  let imported;
  try {
    imported = (await getImportedSchedule(venueDay, venueDay, { requireFresh: true })).reservations;
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "External room schedule is temporarily unavailable",
      },
      { status: 503 },
    );
  }

  if (!isSupabaseConfigured()) {
    const existing = mergeImportedReservations(
      demoListReservations(venueDay),
      imported,
    );
    if (
      overlapsExisting(existing, resourceCode, startsAt, endsAt)
    ) {
      return NextResponse.json(
        {
          error:
            `That time is no longer available, including the ${ROOM_CLEANING_MINUTES}-minute room reset`,
        },
        { status: 409 },
      );
    }
    const created = demoCreateReservation({
      resourceCode,
      guestName,
      guestEmail: body.guestEmail,
      guestPhone: body.guestPhone,
      partySize,
      startsAt,
      durationMinutes,
      markPaid: body.markPaid,
    });
    return NextResponse.json({
      reservation:
        demoUpdateReservation(created.id, { priceCents }) ?? created,
      demo: true,
    });
  }

  const supabase = createAdminClient();
  const { start, end } = venueDayQueryBounds(venueDay);
  const { data: existingRows } = await supabase
    .from("reservations")
    .select("*")
    .eq("resource_code", resourceCode)
    .gte("starts_at", start)
    .lte("starts_at", end);

  const existing = mergeImportedReservations(
    (existingRows ?? []).map((row) => rowToReservation(row as ReservationRow)),
    imported,
  );
  if (overlapsExisting(existing, resourceCode, startsAt, endsAt)) {
    return NextResponse.json(
      {
        error:
          `That time is no longer available, including the ${ROOM_CLEANING_MINUTES}-minute room reset`,
      },
      { status: 409 },
    );
  }

  const confirmationCode = generateConfirmationCode(resourceCode);
  try {
    const data = await insertReservationAtomically(supabase, {
      confirmation_code: confirmationCode,
      reservation_token: confirmationCode,
      resource_code: resourceCode,
      booking_type: resource.bookingType,
      guest_name: guestName,
      guest_email: body.guestEmail ?? null,
      guest_phone: body.guestPhone ?? null,
      party_size: partySize,
      starts_at: startsAt,
      ends_at: endsAt,
      duration_minutes: durationMinutes,
      price_cents: priceCents,
      payment_status: body.markPaid ? "paid" : "pending",
      status: body.markPaid ? "confirmed" : "pending_payment",
    });
    return NextResponse.json({
      reservation: rowToReservation(data),
      demo: false,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Booking failed";
    return NextResponse.json(
      { error: message },
      { status: message.includes("just booked") ? 409 : 500 },
    );
  }
}

export async function OPTIONS() {
  return NextResponse.json({ resources: RESOURCES });
}
