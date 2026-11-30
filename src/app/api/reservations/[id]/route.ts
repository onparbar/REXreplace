import { NextRequest, NextResponse } from "next/server";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  demoDeleteReservation,
  demoGetReservation,
  demoListSinga,
  demoUpdateReservation,
} from "@/lib/reservations/demo-store";
import {
  rowToReservation,
  rowToSinga,
  type ReservationRow,
  type SingaRow,
} from "@/lib/reservations/map";
import { endSingaSession } from "@/lib/singa/session";
import { isSessionLive } from "@/lib/singa/session-utils";
import { requireStaffApi } from "@/lib/staff-request";
import { readJsonBody } from "@/lib/http-input";
import { normalizeStaffNotes } from "@/lib/reservations/staff-notes";
import {
  rescheduleStaffReservation,
  StaffRescheduleRequestError,
} from "@/lib/reservations/staff-reschedule-server";

const VALID_STATUSES = new Set([
  "pending_payment",
  "confirmed",
  "checked_in",
  "completed",
  "cancelled",
  "no_show",
]);
const VALID_PAYMENT_STATUSES = new Set(["pending", "paid", "venue_pending"]);

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const unauthorized = await requireStaffApi(req);
  if (unauthorized) return unauthorized;
  const { id } = await ctx.params;
  const body = await readJsonBody<{
    status?: string;
    paymentStatus?: string;
    startsAt?: string;
    endsAt?: string;
    resourceCode?: string;
    expectedUpdatedAt?: string;
    staffNotes?: unknown;
    expectedStaffNotes?: unknown;
  }>(req);
  if (!body) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

  if (Object.hasOwn(body, "staffNotes")) {
    if (Object.keys(body).some((key) => !["staffNotes", "expectedStaffNotes"].includes(key)) ||
      !(body.expectedStaffNotes === null || typeof body.expectedStaffNotes === "string")) {
      return NextResponse.json({ error: "Reload the booking before saving notes" }, { status: 400 });
    }
    let staffNotes: string | null;
    try {
      staffNotes = normalizeStaffNotes(body.staffNotes);
    } catch (error) {
      return NextResponse.json({ error: (error as Error).message }, { status: 400 });
    }
    if (!isSupabaseConfigured()) {
      const existing = demoGetReservation(id);
      if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
      if ((existing.staffNotes ?? null) !== body.expectedStaffNotes) {
        return NextResponse.json({ error: "Another staff member changed these notes. Reopen the booking before saving." }, { status: 409 });
      }
      demoUpdateReservation(id, { staffNotes });
      return NextResponse.json({ staffNotes });
    }
    const supabase = createAdminClient();
    const update = supabase.from("reservations").update({ staff_notes: staffNotes }).eq("id", id);
    const { data, error } = await (body.expectedStaffNotes === null
      ? update.is("staff_notes", null)
      : update.eq("staff_notes", body.expectedStaffNotes)).select("id,staff_notes").maybeSingle();
    if (error) return NextResponse.json({ error: "Could not save notes. Please try again." }, { status: 500 });
    if (!data) {
      const existing = await supabase.from("reservations").select("id").eq("id", id).maybeSingle();
      if (existing.error) return NextResponse.json({ error: "Could not save notes. Please try again." }, { status: 500 });
      return NextResponse.json({ error: existing.data
        ? "Another staff member changed these notes. Reopen the booking before saving."
        : "Booking no longer exists" }, { status: existing.data ? 409 : 404 });
    }
    return NextResponse.json({ staffNotes: data.staff_notes });
  }

  const isReschedule =
    body.startsAt !== undefined ||
    body.endsAt !== undefined ||
    body.resourceCode !== undefined ||
    body.expectedUpdatedAt !== undefined;
  if (isReschedule) {
    if (
      body.status ||
      body.paymentStatus ||
      !body.startsAt ||
      !body.resourceCode ||
      !body.expectedUpdatedAt
      || typeof body.startsAt !== "string" || typeof body.resourceCode !== "string" ||
      typeof body.expectedUpdatedAt !== "string" || (body.endsAt !== undefined && typeof body.endsAt !== "string")
    ) {
      return NextResponse.json(
        { error: "Choose a valid room and time to move this reservation" },
        { status: 400 },
      );
    }

    try {
      const reservation = await rescheduleStaffReservation(id, {
        startsAt: body.startsAt,
        endsAt: body.endsAt,
        resourceCode: body.resourceCode,
        expectedUpdatedAt: body.expectedUpdatedAt,
      });
      return NextResponse.json({ reservation });
    } catch (error) {
      if (error instanceof StaffRescheduleRequestError) {
        return NextResponse.json(
          { error: error.message },
          { status: error.status },
        );
      }
      return NextResponse.json(
        {
          error:
            error instanceof Error
              ? error.message
              : "Could not move reservation",
        },
        { status: 500 },
      );
    }
  }

  if (
    (!body.status && !body.paymentStatus) ||
    (body.status && !VALID_STATUSES.has(body.status)) ||
    (body.paymentStatus && !VALID_PAYMENT_STATUSES.has(body.paymentStatus))
  ) {
    return NextResponse.json({ error: "Invalid reservation update" }, { status: 400 });
  }

  if (!isSupabaseConfigured()) {
    const updated = demoUpdateReservation(id, {
      ...(body.status
        ? {
            status: body.status as Parameters<
              typeof demoUpdateReservation
            >[1]["status"],
          }
        : {}),
      ...(body.paymentStatus
        ? {
            paymentStatus: body.paymentStatus as Parameters<
              typeof demoUpdateReservation
            >[1]["paymentStatus"],
          }
        : {}),
    });
    if (!updated) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    return NextResponse.json({ reservation: updated });
  }

  const patch: Record<string, string> = {};
  if (body.status) patch.status = body.status;
  if (body.paymentStatus) patch.payment_status = body.paymentStatus;

  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("reservations")
    .update(patch)
    .eq("id", id)
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    reservation: rowToReservation(data as ReservationRow),
  });
}

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const unauthorized = await requireStaffApi(req);
  if (unauthorized) return unauthorized;
  const { id } = await ctx.params;

  if (!isSupabaseConfigured()) {
    const r = demoGetReservation(id);
    if (!r) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ reservation: r, staffNotes: r.staffNotes ?? null });
  }

  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("reservations")
    .select("*")
    .eq("id", id)
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    reservation: rowToReservation(data as ReservationRow),
    staffNotes: data.staff_notes ?? null,
  });
}

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const unauthorized = await requireStaffApi(req);
  if (unauthorized) return unauthorized;
  const { id } = await ctx.params;

  if (!isSupabaseConfigured()) {
    const reservation = demoGetReservation(id);
    if (!reservation) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const liveSession =
      demoListSinga(id).find((session) => isSessionLive(session)) ?? null;
    if (liveSession) {
      try {
        await endSingaSession(reservation, liveSession, true);
      } catch (e) {
        return NextResponse.json(
          {
            error:
              e instanceof Error
                ? e.message
                : "Could not turn off room before deleting",
          },
          { status: 400 },
        );
      }
    }

    demoDeleteReservation(id);
    return NextResponse.json({ ok: true });
  }

  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("reservations")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const reservation = rowToReservation(data as ReservationRow);
  const { data: sessionRows, error: sessionError } = await supabase
    .from("singa_sessions")
    .select("*")
    .eq("reservation_id", id)
    .order("created_at", { ascending: false });

  if (sessionError) {
    return NextResponse.json({ error: sessionError.message }, { status: 500 });
  }

  const liveSession =
    (sessionRows ?? [])
      .map((row) => rowToSinga(row as SingaRow))
      .find((session) => isSessionLive(session)) ?? null;
  if (liveSession) {
    try {
      await endSingaSession(reservation, liveSession, false);
    } catch (e) {
      return NextResponse.json(
        {
          error:
            e instanceof Error
              ? e.message
              : "Could not turn off room before deleting",
        },
        { status: 400 },
      );
    }
  }

  const { error: deleteError } = await supabase
    .from("reservations")
    .delete()
    .eq("id", id);

  if (deleteError) {
    return NextResponse.json({ error: deleteError.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
