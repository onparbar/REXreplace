import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { firstRebookingDay, royalRebookingOptions, validRebookingDay } from "@/lib/booking/royal-rebooking";
import { resourceByCode } from "@/lib/constants";
import { getImportedSchedule, mergeImportedReservations } from "@/lib/entertainment-schedule/client";
import { formatDateLabel, formatTimeRange } from "@/lib/format";
import { readJsonBody } from "@/lib/http-input";
import { PARTY_ROOM_PREVIEW_PRICING } from "@/lib/pricing-config";
import { getVenuePricingSnapshot } from "@/lib/pricing-config-store";
import { consumeRateLimit } from "@/lib/rate-limit";
import { generateConfirmationCode } from "@/lib/reservations/codes";
import { sendSms } from "@/lib/sms/twilio";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchReservationsForVenueDay } from "@/lib/supabase/reservation-queries";
import { operatingDayInVenue } from "@/lib/venue-time";

function reply(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

const inactive = () => reply({ error: "This private link is no longer active. Please contact On Par." }, 410);
const conflict = () => reply({ error: "That time is no longer available. Please choose another time." }, 409);

type Booking = { resource_code: string; starts_at: string; ends_at: string };
function receipt(row: Booking) {
  return { room: resourceByCode(row.resource_code)!.name, startsAt: row.starts_at, endsAt: row.ends_at };
}

export async function POST(req: NextRequest) {
  if (!consumeRateLimit(req, "royal-rebooking", 60, 60_000).allowed) {
    return reply({ error: "Please wait a minute before trying again." }, 429);
  }
  const body = await readJsonBody<Record<string, unknown>>(req, 1024);
  if (!body || typeof body.token !== "string" || !["options", "confirm"].includes(String(body.action))) {
    return inactive();
  }
  const day = body.day ?? firstRebookingDay();
  if (!validRebookingDay(day)) return reply({ error: "Choose a future date." }, 400);

  // The local walkthrough never reads guest records, claims inventory, or texts anyone.
  if (process.env.NODE_ENV === "development" && body.token === "preview") {
    const rooms = royalRebookingOptions(day, PARTY_ROOM_PREVIEW_PRICING, []);
    if (body.action === "options") return reply({ day, rooms, preview: true });
    const room = rooms.find(r => r.code === body.room);
    const slot = room?.slots.find(s => s.startsAt === body.startsAt);
    if (!room || !slot) return conflict();
    return reply({ preview: true, receipt: { room: room.name, startsAt: slot.startsAt,
      endsAt: new Date(Date.parse(slot.startsAt) + 3600000).toISOString() } });
  }
  if (!/^[A-Za-z0-9_-]{43}$/.test(body.token) || process.env.NODE_ENV !== "production") return inactive();
  try {
    const hash = createHash("sha256").update(body.token).digest("hex");
    const db = createAdminClient();
    const invite = await db.from("royal_rebooking").select("redeemed_id")
      .eq("token_hash", hash).gt("expires_at", new Date().toISOString()).maybeSingle();
    if (invite.error) throw invite.error;
    if (!invite.data) return inactive();
    if (invite.data.redeemed_id) {
      const saved = await db.from("reservations").select("resource_code,starts_at,ends_at")
        .eq("id", invite.data.redeemed_id).in("status", ["confirmed", "checked_in"]).maybeSingle();
      if (saved.error) throw saved.error;
      return saved.data ? reply({ receipt: receipt(saved.data) }) : inactive();
    }

    const [pricing, local, external] = await Promise.all([
      getVenuePricingSnapshot(), fetchReservationsForVenueDay(day),
      getImportedSchedule(day, day, { requireFresh: true }),
    ]);
    if (!pricing.revision || external.health !== "fresh") throw new Error("Unavailable");
    const rooms = royalRebookingOptions(day, pricing.config, mergeImportedReservations(local, external.reservations));
    if (body.action === "options") return reply({ day, rooms });
    const room = rooms.find(r => r.code === body.room);
    const slot = room?.slots.find(s => s.startsAt === body.startsAt);
    if (!room || !slot) return conflict();

    const { data, error } = await db.rpc("redeem_royal_rebooking", {
      p_hash: hash, p_room: room.code, p_start: slot.startsAt,
      p_code: generateConfirmationCode(room.code), p_pricing_revision: pricing.revision,
    });
    if (error?.message === "invitation_unavailable") return inactive();
    if (error?.code === "23P01" || error?.message === "selection_unavailable") return conflict();
    if (error || !data) throw new Error("Not confirmed");
    const saved = receipt(data);
    const message = [
      "On Par Entertainment: Your karaoke reservation is confirmed!",
      saved.room + ", " + formatDateLabel(operatingDayInVenue(saved.startsAt)) + ", " +
        formatTimeRange(saved.startsAt, saved.endsAt) + " ET. No payment due.",
      "Check in with this phone number at the kiosk in the public karaoke space (not your room) up to 5 minutes early.",
      "Reply STOP to opt out.",
    ].join(" ");
    await sendSms(data.guest_phone, message, { singleAttempt: true }).catch(() => false);
    return reply({ receipt: saved });
  } catch {
    return reply({ error: "We couldn't verify your reservation. Refresh to check its status." }, 503);
  }
}
