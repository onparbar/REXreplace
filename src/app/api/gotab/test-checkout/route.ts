import { NextRequest, NextResponse } from "next/server";
import { addHours } from "date-fns";
import { isGoTabConfigured } from "@/lib/gotab/config";
import { createDepositTab } from "@/lib/gotab/rest";
import { resolveGoTabMap } from "@/lib/gotab/map-resolver";
import { gotabGraphQL } from "@/lib/gotab/client";
import { demoCreateReservation } from "@/lib/reservations/demo-store";
import { buildGoTabLiteCheckoutUrl } from "@/lib/gotab/checkout-url";
import { requireStaffApi } from "@/lib/staff-request";

const TAB_HREF_QUERY = `query TabHref($locationUuid: String!, $tabUuid: String!) {
  location(locationUuid: $locationUuid) {
    tab(tabUuid: $tabUuid) {
      tabUuid
      href
      name
      status
      total
      balanceDue
    }
  }
}`;

/**
 * Dev/test: create a real GoTab deposit tab for a small karaoke booking.
 * Guest pays via the returned payUrl (GoTab guest checkout).
 *
 * POST body (optional):
 * { "phoneNumber": "+19377056024", "resourceCode": "DI", "amountCents": 100 }
 */
export async function POST(req: NextRequest) {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json(
      { error: "Test checkout disabled in production" },
      { status: 403 },
    );
  }
  const unauthorized = await requireStaffApi(req);
  if (unauthorized) return unauthorized;

  if (!isGoTabConfigured()) {
    return NextResponse.json(
      { error: "GoTab not configured — add keys to .env.local" },
      { status: 503 },
    );
  }

  const body = (await req.json().catch(() => ({}))) as {
    phoneNumber?: string;
    resourceCode?: string;
    amountCents?: number;
    guestName?: string;
  };

  const phoneNumber = body.phoneNumber?.trim() || "+15555550100";
  const resourceCode = body.resourceCode?.trim() || "DI";
  const amountCents = body.amountCents ?? 100;
  const guestName = body.guestName?.trim() || "REX Test Guest";

  const starts = addHours(new Date(), 24);
  starts.setMinutes(0, 0, 0);

  const reservation = demoCreateReservation({
    resourceCode,
    guestName,
    guestPhone: phoneNumber,
    partySize: 2,
    startsAt: starts.toISOString(),
    durationMinutes: 60,
    markPaid: false,
  });

  reservation.priceCents = amountCents;

  try {
    const resolved = await resolveGoTabMap(true);
    const mapping = resolved.productMap[resourceCode];

    if (!mapping?.productUuid) {
      return NextResponse.json(
        {
          error: `No GoTab product matched for ${resourceCode}`,
          unmatchedResources: resolved.auto?.unmatchedResources,
          hint: "Check GET /api/gotab/catalog",
        },
        { status: 422 },
      );
    }

    const tab = await createDepositTab(reservation, amountCents, phoneNumber);

    let payUrl: string | null = tab.href ?? null;
    let tabDetails: Record<string, unknown> | null = null;

    if (tab.tabUuid && !payUrl) {
      const cfg = (await import("@/lib/gotab/config")).getGoTabConfig();
      try {
        const data = await gotabGraphQL<{
          location: {
            tab: {
              href?: string;
              tabUuid?: string;
              name?: string;
              status?: string;
              total?: number;
              balanceDue?: number;
            } | null;
          } | null;
        }>(TAB_HREF_QUERY, {
          locationUuid: cfg.locationUuid,
          tabUuid: tab.tabUuid,
        });
        tabDetails = data.location?.tab as Record<string, unknown> | null;
        payUrl = data.location?.tab?.href ?? null;
      } catch {
        payUrl = `https://gotab.io/loc/${cfg.locationUuid}/tabs/${tab.tabUuid}`;
      }
    }
    if (payUrl) {
      payUrl = buildGoTabLiteCheckoutUrl(
        payUrl,
        reservation,
        phoneNumber,
        req.nextUrl.origin,
      );
    }

    return NextResponse.json({
      ok: true,
      warning:
        "This creates a REAL tab on your GoTab location. Paying the link charges real money.",
      reservation: {
        id: reservation.id,
        confirmationCode: reservation.confirmationCode,
        resourceCode,
        amountCents,
        guestName,
        phoneNumber,
      },
      gotab: {
        tabUuid: tab.tabUuid,
        tabId: tab.tabId,
        payUrl,
        tabDetails,
      },
      nextSteps: payUrl
        ? [
            "Open payUrl in a browser (or send to guest phone)",
            "Complete payment with card or wallet",
            "Run POST /api/gotab/sync?day=YYYY-MM-DD or wait for webhook",
            "Reservation should show Paid on /staff",
          ]
        : [
            "Tab created but no pay URL returned — check GoTab manager → Tabs",
            `Search for confirmation ${reservation.confirmationCode}`,
          ],
    });
  } catch (e) {
    return NextResponse.json(
      {
        error: e instanceof Error ? e.message : "Checkout test failed",
        reservationId: reservation.id,
        confirmationCode: reservation.confirmationCode,
      },
      { status: 500 },
    );
  }
}
