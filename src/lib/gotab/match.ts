import { RESOURCES, resourceByCode } from "@/lib/constants";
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
    if (typeof v === "string" && v.includes(token)) return true;
    if (v && typeof v === "object" && notesContainToken(v, token, platformKey)) {
      return true;
    }
  }
  return JSON.stringify(obj).includes(token);
}

function itemMatchesResource(itemName: string, resourceCode: string): boolean {
  const resource = resourceByCode(resourceCode);
  if (!resource) return false;
  const name = normalize(itemName);
  const room = normalize(resource.name);
  if (name.includes(room)) return true;
  if (resource.publicName && name.includes(normalize(resource.publicName))) {
    return true;
  }
  return containsStandalone(name, resourceCode);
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
    const linked = reservations.find((r) => r.gotabTabUuid === tabUuid);
    if (linked) {
      return {
        reservationId: linked.id,
        reason: "linked_tab_uuid",
        resourceCode: linked.resourceCode,
      };
    }
  }

  const names = (tab.itemsList ?? []).map((i) => i.name ?? "");
  const tabName = normalize(tab.name ?? "");

  for (const r of reservations) {
    const token = reservationToken(r);
    if (tabName.includes(normalize(token))) {
      return { reservationId: r.id, reason: "confirmation_in_tab_name", resourceCode: r.resourceCode };
    }
    for (const item of tab.itemsList ?? []) {
      if (notesContainToken(item.notes, token, cfg.notesPlatformKey)) {
        return { reservationId: r.id, reason: "reservation_token_in_notes", resourceCode: r.resourceCode };
      }
      const itemName = item.name ?? "";
      if (itemName.includes(token)) {
        return { reservationId: r.id, reason: "confirmation_in_item_name", resourceCode: r.resourceCode };
      }
    }
  }

  for (const r of reservations) {
    const guest = normalize(r.guestName);
    if (guest.length >= 3 && tabName.includes(guest)) {
      const resourceCode = guessResourceCodeFromTab(tab, productMap);
      if (resourceCode === r.resourceCode) {
        return { reservationId: r.id, reason: "guest_name_and_room", resourceCode };
      }
    }
  }

  for (const r of reservations) {
    if (names.some((n) => itemMatchesResource(n, r.resourceCode))) {
      const guest = normalize(r.guestName);
      if (guest.length >= 3 && tabName.includes(guest)) {
        return { reservationId: r.id, reason: "room_item_match", resourceCode: r.resourceCode };
      }
    }
  }

  return {
    reservationId: null,
    reason: "no_match",
    resourceCode: guessResourceCodeFromTab(tab, productMap),
  };
}
