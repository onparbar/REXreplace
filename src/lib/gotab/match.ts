import { RESOURCES } from "@/lib/constants";
import type { Reservation } from "@/lib/types/reservation";
import type { GoTabProductMapping } from "./config";
import { getGoTabConfig } from "./config";
import type { GoTabTabNode } from "./tabs";

function normalize(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsStandalone(value: string, token: string): boolean {
  const normalizedToken = normalize(token);
  if (!normalizedToken) return false;
  return new RegExp(
    `(^|[^a-z0-9])${escapeRegExp(normalizedToken)}([^a-z0-9]|$)`,
    "i",
  ).test(normalize(value));
}

export function reservationToken(reservation: Reservation): string {
  return reservation.confirmationCode;
}

function notesContainToken(notes: unknown, token: string, platformKey: string): boolean {
  if (!notes || typeof notes !== "object") return false;
  const obj = notes as Record<string, unknown>;
  const platform = obj[platformKey];
  if (platform && typeof platform === "object") {
    const p = platform as Record<string, unknown>;
    if (p.reservation_token === token) return true;
  }
  for (const v of Object.values(obj)) {
    if (typeof v === "string" && containsStandalone(v, token)) return true;
    if (v && typeof v === "object" && notesContainToken(v, token, platformKey)) {
      return true;
    }
  }
  return false;
}

// The original checkout ID must not be replaced by a name-based sync match.
export function reservationCheckoutTabUuid(reservation: Reservation): string | null {
  return reservation.gotabDepositTabUuid || reservation.gotabTabUuid || null;
}

export function guessResourceCodeFromTab(
  tab: GoTabTabNode,
  productMap?: Record<string, GoTabProductMapping>,
): string | null {
  const names = (tab.itemsList ?? []).map((i) => i.name ?? "").filter(Boolean);
  const tabName = tab.name ?? "";
  const haystack = normalize([tabName, ...names].join(" "));

  for (const r of RESOURCES) {
    if (haystack.includes(normalize(r.name))) return r.code;
    if (r.publicName && haystack.includes(normalize(r.publicName))) return r.code;
    if (containsStandalone(haystack, r.code)) return r.code;
  }

  const map = productMap ?? getGoTabConfig().productMap;
  for (const r of RESOURCES) {
    const mapped = map[r.code];
    if (!mapped) continue;
    if (names.some((n) => n.includes(mapped.productUuid))) return r.code;
  }

  return null;
}

export type TabMatchResult = {
  reservationId: string | null;
  reason: string;
  resourceCode: string | null;
};

export function matchTabToReservation(
  tab: GoTabTabNode,
  reservations: Reservation[],
  productMap?: Record<string, GoTabProductMapping>,
): TabMatchResult {
  const cfg = getGoTabConfig();
  const tabUuid = tab.tabUuid ?? null;

  if (tabUuid) {
    const linked = reservations.filter((r) => reservationCheckoutTabUuid(r) === tabUuid);
    if (linked.length > 1) {
      return { reservationId: null, reason: "ambiguous_linked_tab", resourceCode: null };
    }
    if (linked.length === 1) {
      return {
        reservationId: linked[0].id,
        reason: "linked_tab_uuid",
        resourceCode: linked[0].resourceCode,
      };
    }
  }

  const tabName = normalize(tab.name ?? "");
  const matches: Array<{ reservation: Reservation; reason: string }> = [];
  for (const r of reservations) {
    const linked = reservationCheckoutTabUuid(r);
    if (linked && tabUuid && linked !== tabUuid) continue;
    const token = reservationToken(r);
    if (containsStandalone(tabName, token)) {
      matches.push({ reservation: r, reason: "confirmation_in_tab_name" });
      continue;
    }
    for (const item of tab.itemsList ?? []) {
      if (notesContainToken(item.notes, token, cfg.notesPlatformKey)) {
        matches.push({ reservation: r, reason: "reservation_token_in_notes" });
        break;
      }
      const itemName = item.name ?? "";
      if (containsStandalone(itemName, token)) {
        matches.push({ reservation: r, reason: "confirmation_in_item_name" });
        break;
      }
    }
  }

  if (matches.length === 1) {
    const { reservation: r, reason } = matches[0];
    return { reservationId: r.id, reason, resourceCode: r.resourceCode };
  }

  return {
    reservationId: null,
    reason: matches.length > 1 ? "ambiguous_confirmation" : "no_match",
    resourceCode: guessResourceCodeFromTab(tab, productMap),
  };
}
