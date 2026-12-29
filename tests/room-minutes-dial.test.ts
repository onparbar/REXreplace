import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RoomMinutesDial } from "@/components/dashboard/RoomMinutesDial";

beforeEach(() => vi.stubGlobal("React", React));
afterEach(() => vi.unstubAllGlobals());

function render(value: number, disabled = false) {
  return renderToStaticMarkup(React.createElement(RoomMinutesDial, {
    value, min: 5, max: 180, disabled, label: "Select Prime minutes", onChange: vi.fn(),
  }));
}

describe("Room Deck minute dial", () => {
  it("exposes the selection and limits to assistive technology", () => {
    const html = render(60);
    expect(html).toContain('role="slider"');
    expect(html).toContain('aria-label="Select Prime minutes"');
    expect(html).toContain('aria-valuemin="5"');
    expect(html).toContain('aria-valuemax="180"');
    expect(html).toContain('aria-valuenow="60"');
    expect(html).toContain('aria-valuetext="60 minutes"');
    expect(html).toContain('tabindex="0"');
  });

  it.each([[0, 5], [300, 180]])("clamps displayed %i minutes to %i", (value, expected) => {
    expect(render(value)).toContain(`aria-valuenow="${expected}"`);
  });

  it("takes the dial out of keyboard navigation while actions are busy", () => {
    const html = render(60, true);
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('tabindex="-1"');
  });
});
