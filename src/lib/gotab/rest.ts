import type { Reservation } from "@/lib/types/reservation";
import { resourceByCode } from "@/lib/constants";
import { formatVenueTime, reservationDayInVenue } from "@/lib/venue-time";
import { gotabRest } from "./client";
import { getGoTabConfig } from "./config";
import { resolveGoTabMap } from "./map-resolver";
import { reservationToken } from "./match";
import {
  vipPackageCheckoutLabel,
  vipPackagePricingLines,
  vipPackageSummaryLines,
} from "@/lib/vip-addons";
import { parsePendingModification } from "@/lib/reservations/modification-metadata";
import { partyRoomAddonLines, parsePartyRoomPackage } from "@/lib/party-room-package";

function formatGoTabDateTime(iso: string): string {
  const [year, month, day] = reservationDayInVenue(iso).split("-");
  return `${month}/${day}/${year} ${formatVenueTime(iso)}`;
}

export type CreateTabResult = {
  tabUuid?: string;
  tabId?: string;
  href?: string;
  balanceDue?: number;
  raw: unknown;
};

export type GoTabCheckoutTab = {
  tabUuid?: string;
  tabId?: string;
  status?: string;
  subtotal?: number;
  total?: number;
  xSubtotal?: number;
  xTotal?: number;
  balanceDue?: number;
  items?: Array<{
    itemId?: string;
    itemUuid?: string;
    status?: string;
    subtotal?: number;
  }>;
  payments?: Array<{
    status?: string;
    transactionType?: string;
    amount?: number;
    payAmount?: number;
    subtotal?: number;
    totalAmount?: number;
    last4?: string;
    xCcDigits?: string;
  }>;
};

export type GoTabCheckoutCancelOutcome =
  "voided" | "already_voided" | "payment_detected" | "not_voidable";

export type GoTabCheckoutCancelResult = {
  outcome: GoTabCheckoutCancelOutcome;
  tab: GoTabCheckoutTab;
};

function unwrapTabResponse(raw: unknown): CreateTabResult {
  const body = raw as {
    data?: {
      tabUuid?: string;
      tabId?: string;
      href?: string;
      balanceDue?: number;
    };
    tabUuid?: string;
    tabId?: string;
    href?: string;
  };
  const tab = body.data ?? body;
  return {
    tabUuid: tab.tabUuid,
    tabId: tab.tabId,
    href: tab.href,
    balanceDue: (tab as { balanceDue?: number }).balanceDue,
    raw,
  };
}

function unwrapCheckoutTab(raw: unknown): GoTabCheckoutTab {
  const body = raw as { data?: GoTabCheckoutTab } & GoTabCheckoutTab;
  return body.data ?? body;
}

function upper(value: string | undefined): string {
  return value?.trim().toUpperCase() ?? "";
}

const TERMINAL_FAILED_PAYMENT_STATES = new Set([
  "CANCELED",
  "CANCELLED",
  "DECLINED",
  "FAILED",
  "FAILURE",
  "REFUNDED",
  "VOID",
  "VOIDED",
]);

export function classifyGoTabCheckoutForCancellation(
  tab: GoTabCheckoutTab,
  expectedAmountCents: number,
): Exclude<GoTabCheckoutCancelOutcome, "voided"> | "voidable" {
  const status = upper(tab.status);
  const payments = tab.payments ?? [];
  const unsettledPayments = payments.filter(
    (payment) =>
      !TERMINAL_FAILED_PAYMENT_STATES.has(upper(payment.status)) &&
      !TERMINAL_FAILED_PAYMENT_STATES.has(upper(payment.transactionType)),
  );
  const total = Number(
    tab.total ?? tab.xTotal ?? tab.subtotal ?? tab.xSubtotal ?? 0,
  );
  const balanceDue = Number(tab.balanceDue ?? 0);
  const expected = Math.max(1, Math.round(expectedAmountCents));

  if (
    unsettledPayments.length > 0 ||
    (status === "CLOSED" && total >= expected)
  ) {
    return "payment_detected";
  }
  if (
    status === "CLOSED" &&
    balanceDue <= 0 &&
    total <= 0 &&
    unsettledPayments.length === 0
  ) {
    return "already_voided";
  }
  if (status !== "OPEN" || balanceDue <= 0) {
    return "not_voidable";
  }
  return "voidable";
}

export async function getGoTabCheckoutTab(
  tabUuid: string,
): Promise<GoTabCheckoutTab> {
  const cfg = getGoTabConfig();
  const raw = await gotabRest<unknown>(
    `/loc/${cfg.locationUuid}/tabs/${encodeURIComponent(tabUuid)}`,
    { method: "GET" },
  );
  return unwrapCheckoutTab(raw);
}

export async function cancelUnpaidGoTabCheckout(
  tabUuid: string,
  expectedAmountCents: number,
): Promise<GoTabCheckoutCancelResult> {
  const before = await getGoTabCheckoutTab(tabUuid);
  const initialDisposition = classifyGoTabCheckoutForCancellation(
    before,
    expectedAmountCents,
  );
  if (initialDisposition !== "voidable") {
    return { outcome: initialDisposition, tab: before };
  }

  // Re-read immediately before cancellation so a payment that landed during
  // reconciliation is never intentionally voided as an abandoned checkout.
  const confirmed = await getGoTabCheckoutTab(tabUuid);
  const confirmedDisposition = classifyGoTabCheckoutForCancellation(
    confirmed,
    expectedAmountCents,
  );
  if (confirmedDisposition !== "voidable") {
    return { outcome: confirmedDisposition, tab: confirmed };
  }

  const cfg = getGoTabConfig();
  await gotabRest<unknown>(
    `/loc/${cfg.locationUuid}/tabs/${encodeURIComponent(tabUuid)}/cancel`,
    {
      method: "POST",
      body: JSON.stringify({ reason: "Abandoned reservation checkout" }),
    },
  );

  let after = confirmed;
  for (const delayMs of [0, 150, 400, 800]) {
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    after = await getGoTabCheckoutTab(tabUuid);
    const afterDisposition = classifyGoTabCheckoutForCancellation(
      after,
      expectedAmountCents,
    );
    if (afterDisposition === "already_voided") {
      return { outcome: "voided", tab: after };
    }
    if (afterDisposition === "payment_detected") {
      return { outcome: "payment_detected", tab: after };
    }
  }
  throw new Error(
    "GoTab checkout cancellation did not close at a zero balance",
  );
}

export async function createDepositTab(
  reservation: Reservation,
  depositCents: number,
  phoneNumber?: string,
): Promise<CreateTabResult> {
  const cfg = getGoTabConfig();
  const resolved = await resolveGoTabMap();
  const resource = resourceByCode(reservation.resourceCode);
  const mapping = resolved.productMap[reservation.resourceCode];
  const depositProductUuid =
    mapping?.depositProductUuid ?? mapping?.productUuid;
  const spotUuid = resolved.depositSpotUuid || mapping?.spotUuid;

  if (!depositProductUuid) {
    throw new Error(
      `No deposit product found for room ${reservation.resourceCode}. Check GoTab catalog or set GOTAB_PRODUCT_MAP_JSON override.`,
    );
  }
  if (!spotUuid) {
    throw new Error(
      "No deposit spot found in GoTab catalog. Set GOTAB_DEPOSIT_SPOT_UUID to override.",
    );
  }
  if (!phoneNumber && !reservation.guestPhone) {
    throw new Error("Guest phone required for GoTab tab (phoneNumber)");
  }

  const token = reservationToken(reservation);
  const vipPackageSummary = vipPackageSummaryLines(reservation.vipAddon).join(
    "; ",
  );
  const vipPackagePricing = vipPackagePricingLines(reservation.vipAddon).join(
    "; ",
  );
  const vipCheckoutLabel = vipPackageCheckoutLabel(reservation.vipAddon);
  const partyExtras = partyRoomAddonLines(reservation.notes).join("; ");
  const partyPackage = parsePartyRoomPackage(reservation.notes);
  const modification = parsePendingModification(reservation.notes);
  const isVipAddonPayment = modification?.modificationKind === "vip_addons";
  const vipAdditions = modification?.addedItems
    ?.map((item) => `${item.quantity}x ${item.label}`)
    .join("; ");
  const body = {
    openTab: true,
    phoneNumber: phoneNumber || reservation.guestPhone,
    spotUuid,
    name: `${reservation.guestName} · ${resource?.name ?? reservation.resourceCode}${isVipAddonPayment ? " · VIP add-ons" : ""}`,
    items: [
      {
        product: { productUuid: depositProductUuid },
        quantity: 1,
        name: `${isVipAddonPayment ? "VIP add-ons" : resource?.name ?? reservation.resourceCode} · ${formatGoTabDateTime(reservation.startsAt)}${isVipAddonPayment && vipAdditions ? ` · ${vipAdditions}` : vipCheckoutLabel ? ` · ${vipCheckoutLabel}` : partyExtras ? ` · ${partyExtras} (extras tax included)` : ""}`,
        unitPrice: depositCents,
        notes: {
          [cfg.notesPlatformKey]: {
            reservation_token: token,
            customer_name: reservation.guestName,
            customer_handle: reservation.guestEmail || reservation.guestPhone,
            reservation_date: reservationDayInVenue(reservation.startsAt),
            reservation_start: formatGoTabDateTime(reservation.startsAt),
            reservation_end: formatGoTabDateTime(reservation.endsAt),
            vip_package: vipPackageSummary || undefined,
            vip_pricing: vipPackagePricing || undefined,
            party_room_extras: partyExtras || undefined,
            party_room_extras_tax_cents: partyPackage?.taxCents,
            change_type: isVipAddonPayment ? "vip_addons" : undefined,
            vip_additions: vipAdditions || undefined,
            additional_amount_cents:
              isVipAddonPayment ? modification.additionalAmountCents : undefined,
          },
        },
      },
    ],
  };

  const raw = await gotabRest<unknown>(
    `/loc/${cfg.locationUuid}/tabs`,
    { method: "POST", body: JSON.stringify(body) },
  );

  return unwrapTabResponse(raw);
}

export async function createDayOfTab(
  reservation: Reservation,
  phoneNumber?: string,
): Promise<CreateTabResult> {
  const cfg = getGoTabConfig();
  const resolved = await resolveGoTabMap();
  const mapping = resolved.productMap[reservation.resourceCode];

  if (!mapping?.productUuid) {
    throw new Error(
      `No GoTab product auto-matched for room ${reservation.resourceCode}. Visit /api/gotab/catalog to debug.`,
    );
  }
  if (!mapping.spotUuid) {
    throw new Error(
      `No GoTab spot auto-matched for room ${reservation.resourceCode}. Visit /api/gotab/catalog to debug.`,
    );
  }

  const token = reservationToken(reservation);
  const body: Record<string, unknown> = {
    openTab: true,
    spotUuid: mapping.spotUuid,
    name: `${reservation.guestName} · ${formatGoTabDateTime(reservation.startsAt)}`,
    items: [
      {
        product: { productUuid: mapping.productUuid },
        quantity: 1,
        notes: {
          [cfg.notesPlatformKey]: {
            reservation_token: token,
          },
        },
      },
    ],
    orderDetails: {
      phoneNumber: phoneNumber || reservation.guestPhone || undefined,
    },
  };

  if (reservation.gotabDepositTabUuid) {
    body.preauthSourceTab = { tabUuid: reservation.gotabDepositTabUuid };
  }

  const raw = await gotabRest<unknown>(
    `/loc/${cfg.locationUuid}/tabs`,
    { method: "POST", body: JSON.stringify(body) },
  );

  return unwrapTabResponse(raw);
}
