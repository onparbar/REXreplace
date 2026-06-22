import { NextRequest, NextResponse } from "next/server";
import { addMinutes } from "date-fns";
import { RESOURCES, resourceByCode } from "@/lib/constants";
import { bookWithCheckout } from "@/lib/booking/checkout";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { generateConfirmationCode } from "@/lib/reservations/codes";
import {
  demoCreateReservation,
  demoListReservations,
} from "@/lib/reservations/demo-store";
import { overlapsExisting } from "@/lib/reservations/availability";
import { rowToReservation, type ReservationRow } from "@/lib/reservations/map";
import { createClient } from "@supabase/supabase-js";

function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!.trim();
  return createClient(url, key);
}

export async function GET(req: NextRequest) {
  const day = req.nextUrl.searchParams.get("day");
  const dayIso = day ?? new Date().toISOString().slice(0, 10);

  if (!isSupabaseConfigured()) {
    return NextResponse.json({
      demo: true,
      reservations: demoListReservations(dayIso).map((r) => r),
    });
  }

  const supabase = adminClient();
  const { data, error } = await supabase
    .from("reservations")
    .select("*")
    .gte("starts_at", `${dayIso}T00:00:00.000Z`)
    .lte("starts_at", `${dayIso}T23:59:59.999Z`)
    .order("starts_at", { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    demo: false,
    reservations: (data ?? []).map((row) =>
      rowToReservation(row as ReservationRow),
    ),
  });
}

export async function POST(req: NextRequest) {
  const body = (await req.json()) as {
    resourceCode?: string;
    guestName?: string;
    guestEmail?: string;
    guestPhone?: string;
    partySize?: number;
    startsAt?: string;
    durationMinutes?: number;
    markPaid?: boolean;
    checkout?: boolean;
  };

  // Public booking flow: create reservation + GoTab pay link + Singa code + email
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
      const result = await bookWithCheckout({
        resourceCode,
        guestName,
        guestEmail,
        guestPhone,
        partySize,
        startsAt,
        durationMinutes,
      });
      return NextResponse.json({
        reservation: result.reservation,
        payUrl: result.payUrl,
        singaCode: result.singaCode,
        emailSent: result.emailSent,
        demo: result.demo,
      });
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : "Checkout failed" },
        { status: 500 },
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
      { error: `Party size must be ${resource.capacityMin}–${resource.capacityMax}` },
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
  const priceCents = Math.round(
    (resource.hourlyRateCents * durationMinutes) / 60,
  );

  if (!isSupabaseConfigured()) {
    const existing = demoListReservations(startsAt.slice(0, 10));
    if (
      overlapsExisting(existing, resourceCode, startsAt, endsAt)
    ) {
      return NextResponse.json(
        { error: "That time is no longer available" },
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
    return NextResponse.json({ reservation: created, demo: true });
  }

  const supabase = adminClient();
  const { data: existingRows } = await supabase
    .from("reservations")
    .select("*")
    .eq("resource_code", resourceCode)
    .gte("starts_at", `${startsAt.slice(0, 10)}T00:00:00.000Z`)
    .lte("starts_at", `${startsAt.slice(0, 10)}T23:59:59.999Z`);

  const existing = (existingRows ?? []).map((row) =>
    rowToReservation(row as ReservationRow),
  );
  if (overlapsExisting(existing, resourceCode, startsAt, endsAt)) {
    return NextResponse.json(
      { error: "That time is no longer available" },
      { status: 409 },
    );
  }

  const confirmationCode = generateConfirmationCode(resourceCode);
  const { data, error } = await supabase
    .from("reservations")
    .insert({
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
    })
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    reservation: rowToReservation(data as ReservationRow),
    demo: false,
  });
}

export async function OPTIONS() {
  return NextResponse.json({ resources: RESOURCES });
}
