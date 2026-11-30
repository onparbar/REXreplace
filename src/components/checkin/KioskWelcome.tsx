"use client";

import Image from "next/image";
import { ArrowRight, RefreshCw } from "lucide-react";
import { VENUE_HOME_URL, VENUE_LOGO_URL, VENUE_NAME } from "@/lib/constants";

type Props = {
  mode: "checkin" | "buy";
  onContinue: () => void;
};

export function KioskWelcome({ mode, onContinue }: Props) {
  return (
    <main className={`kiosk-entry-page kiosk-entry-${mode}`}>
      <button type="button" className="checkin-refresh" title="Refresh screen" aria-label="Refresh screen"
        onClick={() => window.location.reload()}>
        <RefreshCw size={22} aria-hidden />
      </button>
      <header className="kiosk-entry-header">
        <a href={VENUE_HOME_URL} aria-label="On Par home">
          <Image src={VENUE_LOGO_URL} alt={VENUE_NAME} width={280} height={72} priority />
        </a>
        <p>Private karaoke</p>
      </header>
      <div className="kiosk-entry-action">
        <h1>
          <button type="button" className="kiosk-entry-button" onClick={onContinue}
            aria-label={mode === "checkin" ? "Check-in to your prepaid Karaoke room" : "Buy karaoke if you do not have a reservation"}>
            <span className="kiosk-entry-label">
              <strong>{mode === "checkin" ? "Check-in" : "Buy karaoke"}</strong>
              <span>{mode === "checkin" ? "to your prepaid Karaoke room" : "if you do not have a reservation"}</span>
            </span>
            <ArrowRight aria-hidden strokeWidth={2.5} />
          </button>
        </h1>
      </div>
    </main>
  );
}
