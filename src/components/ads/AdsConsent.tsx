"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import Script from "next/script";
import { configureRoomAds, denyRoomAds, type AdsWindow } from "@/lib/ads/google-tag";
import { isRoomAdsPage, roomAdsEnabled, ROOM_ADS_ID } from "@/lib/ads/room-booking";
import styles from "./AdsConsent.module.css";

const KEY = "onpar.ads-consent.v1";
const CHANGE = "onpar:ads-consent";
type Choice = "granted" | "denied" | null;
let memoryChoice: Choice = null;

function currentChoice(): Choice {
  if (typeof window === "undefined") return null;
  if ((navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl) return "denied";
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "null") as { choice?: Choice; expires?: number } | null;
    if (stored && typeof stored.expires === "number" && stored.expires > Date.now() && (stored.choice === "granted" || stored.choice === "denied")) return stored.choice;
  } catch { /* A blocked preference store does not prevent booking. */ }
  return memoryChoice;
}

function subscribe(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener(CHANGE, listener);
  window.addEventListener("onpar:ads-ready", listener);
  return () => { window.removeEventListener("storage", listener); window.removeEventListener(CHANGE, listener); window.removeEventListener("onpar:ads-ready", listener); };
}

export function adsAllowedNow() { return currentChoice() === "granted"; }

export function useAdsAllowed() {
  return useSyncExternalStore(subscribe, currentChoice, () => null) === "granted";
}

function scriptNeeded() { return typeof window !== "undefined" && (window as AdsWindow).onparRoomAdsNeedsScript === true; }

export function AdsConsent() {
  const pathname = usePathname();
  const params = useSearchParams();
  const choice = useSyncExternalStore(subscribe, currentChoice, () => null);
  const [editing, setEditing] = useState(false);
  const needsScript = useSyncExternalStore(subscribe, scriptNeeded, () => false);
  const eligible = isRoomAdsPage(pathname, params.get("source"));

  useEffect(() => {
    if (!eligible || !roomAdsEnabled(window.location.origin)) return;
    if (choice !== "granted") {
      denyRoomAds(window as AdsWindow);
      return;
    }
    try {
      configureRoomAds(window as AdsWindow);
      // Reuse an existing Google tag instead of installing a second script.
      const exists = Array.from(document.scripts).some(script => /^https:\/\/www\.googletagmanager\.com\/(gtag\/js|gtm\.js)\?/.test(script.src));
      (window as AdsWindow).onparRoomAdsNeedsScript ??= !exists;
      window.dispatchEvent(new Event("onpar:ads-ready"));
    } catch { /* Advertising must never interfere with checkout. */ }
  }, [choice, eligible]);

  function choose(next: Exclude<Choice, null>) {
    memoryChoice = null;
    try { localStorage.setItem(KEY, JSON.stringify({ choice: next, expires: Date.now() + 180 * 86_400_000 })); } catch { memoryChoice = next; }
    if (next === "denied") denyRoomAds(window as AdsWindow);
    window.dispatchEvent(new Event(CHANGE));
    setEditing(false);
  }

  if (!eligible) return null;
  return <>
    {choice === "granted" && needsScript && <Script id="onpar-google-ads" src={`https://www.googletagmanager.com/gtag/js?id=${ROOM_ADS_ID}`} strategy="afterInteractive" referrerPolicy="no-referrer" />}
    {choice === null || editing ? <aside className={styles.prompt} aria-label="Advertising privacy preferences">
      <p><strong>Your privacy choices</strong>Allow Google Ads cookies and purchase measurement to help us understand which ads lead to room bookings? Booking works either way. No guest or card details are sent.</p>
      <div className={styles.actions}>
        <button type="button" onClick={() => choose("denied")}>No thanks</button>
        <button type="button" onClick={() => choose("granted")}>Allow measurement</button>
      </div>
    </aside> : <button type="button" className={styles.preferences} onClick={() => setEditing(true)}>Ad privacy</button>}
  </>;
}
