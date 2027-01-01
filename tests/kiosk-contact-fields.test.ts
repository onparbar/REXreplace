import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { editKioskField, KioskContactFields } from "@/components/checkin/KioskContactFields";

afterEach(() => vi.unstubAllGlobals());

it("provides independent touch entry and does not submit when tapping a key", () => {
  vi.stubGlobal("React", React);
  const change = vi.fn<(value: string) => void>();
  const html = renderToStaticMarkup(React.createElement(KioskContactFields, {
    values: { name: "", email: "", phone: "+12025550111" },
    onChange: { name: change, email: change, phone: change },
    disabled: false,
  }));
  expect(html.match(/inputMode="none"/gi)).toHaveLength(3);
  expect(html).toContain("Name keyboard");
  expect(html).toContain("(202) 555-0111");
  expect(html).not.toMatch(/<button(?! type="button")/);
});

it("supports insertion, backspace and selection replacement inside a contact field", () => {
  expect(editKioskField("name", "ONEIL", 1, 1, "'")).toEqual({ value: "O'NEIL", caret: 2 });
  expect(editKioskField("name", "Alex", 0, 0, "Backspace")).toEqual({ value: "Alex", caret: 0 });
  expect(editKioskField("email", "a@ex.co", 4, 7, ".com")).toEqual({ value: "a@ex.com", caret: 8 });
  expect(editKioskField("email", "a+x@ex.com", 1, 3, "Backspace")).toEqual({ value: "a@ex.com", caret: 1 });
  expect(editKioskField("email", "a".repeat(251), 251, 251, ".com")).toBeNull();
});

it("counts phone digits instead of spaces, parentheses or hyphens", () => {
  expect(editKioskField("phone", "(202", 4, 4, "5")).toEqual({ value: "(202) 5", caret: 7 });
  expect(editKioskField("phone", "(202) 555-0", 11, 11, "Backspace")).toEqual({ value: "(202) 555", caret: 9 });
  expect(editKioskField("phone", "(202) 555-0111", 6, 9, "4")).toEqual({ value: "(202) 401-11", caret: 7 });
  expect(editKioskField("phone", "(202) 555-0111", 14, 14, "0")).toBeNull();
});
