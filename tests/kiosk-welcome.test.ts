import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { KioskWelcome } from "@/components/checkin/KioskWelcome";
import PaymentLinkSent from "@/app/checkin/payment-link-sent/page";
import CheckInPage from "@/app/checkin/page";
import { CustomerBookingPage } from "@/components/book/CustomerBookingPage";
import KioskRoomsPage from "@/app/buy/rooms/page";

const nav = vi.hoisted(() => ({ params: new URLSearchParams(), push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: nav.push, replace: nav.replace }), useSearchParams: () => nav.params }));
beforeEach(() => { vi.stubGlobal("React", React); nav.params = new URLSearchParams(); });
afterEach(() => vi.unstubAllGlobals());

it.each([
  ["checkin", "Check-in to your prepaid Karaoke room"],
  ["buy", "Buy karaoke if you do not have a reservation"],
] as const)("renders one distinct primary action for the %s kiosk", (mode, label) => {
  const html = renderToStaticMarkup(React.createElement(KioskWelcome, { mode, onContinue: vi.fn() }));
  expect(html).toContain(`kiosk-entry-${mode}`);
  expect(html).toContain(label);
  expect(html).toContain('class="kiosk-entry-button"');
  expect(html).toContain(`aria-label="${label}"`);
  expect(html).toContain(`<strong>${mode === "checkin" ? "Check-in" : "Buy karaoke"}</strong>`);
  if (mode === "buy") expect(html).toContain("<span>if you do not have a reservation</span>");
  expect(html).toContain('aria-label="Refresh screen"');
  expect(html).not.toContain('type="tel"');
});

it("starts check-in on its welcome screen rather than showing a phone keypad immediately", () => {
  const html = renderToStaticMarkup(React.createElement(CheckInPage));
  expect(html).toContain("Check-in to your prepaid Karaoke room");
  expect(html).not.toContain("Find my booking");
  expect(html).not.toContain('class="checkin-back"');
});

it("provides the intermediate room-choice screen before the full booking catalog", () => {
  const html = renderToStaticMarkup(React.createElement(KioskRoomsPage));
  expect(html).toContain("Next available rooms");
  expect(html).not.toContain("Highest price");
  expect(html).not.toContain('aria-label="Sort available rooms"');
  expect(html).toContain("Soonest first");
  expect(html).toContain("More times and rooms");
  expect(html).toContain('href="/buy"');
  expect(html).not.toContain("Pick the vibe.");
});

it.each([["buy", "/buy/rooms"], ["checkin", "/checkin"]])("keeps the %s kiosk's logo and back navigation within its own flow", (source, home) => {
  nav.params = new URLSearchParams({ source });
  const html = renderToStaticMarkup(React.createElement(CustomerBookingPage));
  expect(html).toContain("customer-shell-kiosk-booking");
  expect(html).toContain(`href="${home}"`);
  expect(html).toContain("Go back");
});

it("leaves the ordinary customer site's logo destination unchanged", () => {
  const html = renderToStaticMarkup(React.createElement(CustomerBookingPage));
  expect(html).toContain('href="https://onparbar.com"');
  expect(html).not.toContain("customer-shell-kiosk-booking");
});

it("returns a buy kiosk payment-link confirmation to buy without claiming payment is complete", async () => {
  const html = renderToStaticMarkup(await PaymentLinkSent({ searchParams: Promise.resolve({ source: "buy" }) }));
  expect(html).toContain('href="/buy"');
  expect(html).toContain("Buy another room");
  expect(html).toContain("prepaid karaoke check-in kiosk");
  expect(html).toContain("not confirmed until GoTab shows");
});

it("keeps existing payment-link confirmations returning to check-in and rejects arbitrary source destinations", async () => {
  for (const source of [undefined, "https://other.example"]) {
    const html = renderToStaticMarkup(await PaymentLinkSent({ searchParams: Promise.resolve({ source }) }));
    expect(html).toContain('href="/checkin"');
    expect(html).toContain("Return to check-in");
    expect(html).not.toContain('href="/buy"');
  }
});
