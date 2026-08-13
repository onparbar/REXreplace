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
        name: `${isVipAddonPayment ? "VIP add-ons" : resource?.name ?? reservation.resourceCode} · ${formatGoTabDateTime(reservation.startsAt)}${isVipAddonPayment && vipAdditions ? ` · ${vipAdditions}` : vipCheckoutLabel ? ` · ${vipCheckoutLabel}` : ""}`,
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
