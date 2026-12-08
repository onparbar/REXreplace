import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { KioskControls } from "@/components/checkin/KioskControls";

const route = vi.hoisted(() => ({ pathname: "/buy", params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname, useSearchParams: () => route.params }));
beforeEach(() => { vi.stubGlobal("React", React); route.pathname = "/buy"; route.params = new URLSearchParams(); });
afterEach(() => vi.unstubAllGlobals());

it.each(["/buy", "/buy/rooms", "/checkin", "/checkin/payment-link-sent"])("exposes both kiosk destinations on %s", pathname => {
  route.pathname = pathname;
  const html = renderToStaticMarkup(React.createElement(KioskControls));
  expect(html).toContain('aria-label="Switch kiosk mode"');
  expect(html).toContain('href="/buy"');
  expect(html).toContain('href="/checkin"');
  expect(html.match(/aria-current="page"/g)).toHaveLength(1);
});

it("keeps the switch on buy-sourced booking pages", () => {
  route.pathname = "/";
  route.params.set("source", "buy");
  expect(renderToStaticMarkup(React.createElement(KioskControls))).toContain('class="kiosk-mode-option buy" aria-current="page"');
});

it("does not add kiosk controls to the ordinary booking site or staff dashboard", () => {
  for (const pathname of ["/", "/staff"]) {
    route.pathname = pathname;
    expect(renderToStaticMarkup(React.createElement(KioskControls))).toBe("");
  }
});
