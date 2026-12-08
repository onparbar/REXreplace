"use client";

import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { kioskModeForRoute, watchKioskInactivity } from "@/lib/booking/kiosk-inactivity";

export function KioskControls() {
  const pathname = usePathname();
  const params = useSearchParams();
  const mode = kioskModeForRoute(pathname, params.get("source"));

  useEffect(() => {
    if (mode !== "buy" || pathname === "/buy") return;
    // Full navigation clears any entered guest details and pending client state.
    return watchKioskInactivity(window, document, () => window.location.replace("/buy"));
  }, [mode, pathname]);

  if (!mode) return null;
  return <nav className="kiosk-mode-bar" aria-label="Switch kiosk mode">
    <a href="/buy" className="kiosk-mode-option buy" aria-current={mode === "buy" ? "page" : undefined}>Buy karaoke</a>
    <a href="/checkin" className="kiosk-mode-option checkin" aria-current={mode === "checkin" ? "page" : undefined}>Check-in</a>
  </nav>;
}
