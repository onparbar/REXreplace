import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { CreatorCredit } from "@/components/book/CreatorCredit";

afterEach(() => vi.unstubAllGlobals());

it("renders a discoverable placeholder link without a popup or fake destination", () => {
  vi.stubGlobal("React", React);
  const html = renderToStaticMarkup(React.createElement(CreatorCredit));
  expect(html).toContain('aria-label="App creator: Derek Pethel"');
  expect(html).toContain('<a ');
  expect(html).toContain('role="link"');
  expect(html).toContain('aria-disabled="true"');
  expect(html).not.toContain('role="tooltip"');
  expect(html).not.toContain('title=');
  expect(html.match(/Created by Derek Pethel/g)).toHaveLength(1);
  expect(html).not.toContain("<span");
  expect(html).not.toContain("href=");
  expect(html).not.toContain("<script");
});

it("becomes a normal hyperlink when the creator supplies their website", () => {
  vi.stubGlobal("React", React);
  const html = renderToStaticMarkup(React.createElement(CreatorCredit, { href: "https://example.com/creator" }));
  expect(html).toContain('href="https://example.com/creator"');
  expect(html).not.toContain("aria-disabled");
  expect(html).not.toContain('role="tooltip"');
});
