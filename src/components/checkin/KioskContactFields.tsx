"use client";

import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { ArrowRight, ArrowBigUp, Check, Delete, X } from "lucide-react";
import { formatKioskPhone, phoneDigits } from "./KioskPhoneKeypad";
import styles from "./KioskContactFields.module.css";

const fields = ["name", "email", "phone"] as const;
type Field = typeof fields[number];
type Props = {
  values: Record<Field, string>;
  onChange: Record<Field, (value: string) => void>;
  disabled: boolean;
};

const labels = { name: "Name", email: "Email", phone: "Phone" };
const limits = { name: 100, email: 254, phone: 10 };
const letterRows = ["1234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm"];

// Treat phone punctuation as display-only when deleting or replacing a selection.
export function editKioskField(field: Field, value: string, start: number, end: number, key: string) {
  if (field === "phone") {
    start = phoneDigits(value.slice(0, start)).length;
    end = phoneDigits(value.slice(0, end)).length;
    value = phoneDigits(value);
  }
  if (key === "Backspace") {
    if (start === end) start = Math.max(0, start - 1);
    key = "";
  }
  const next = value.slice(0, start) + key + value.slice(end);
  if (next.length > limits[field]) return null;
  const caret = start + key.length;
  if (field !== "phone") return { value: next, caret };
  return { value: formatKioskPhone(next), caret: formatKioskPhone(next.slice(0, caret)).length };
}

export function KioskContactFields({ values, onChange, disabled }: Props) {
  const [active, setActive] = useState<Field | null>("name");
  const [shift, setShift] = useState<boolean | null>(null);
  const inputs = useRef<Partial<Record<Field, HTMLInputElement>>>({});
  const pendingCaret = useRef<number | null>(null);
  const uppercase = shift ?? (active === "name" && (!values.name || /[ '-]$/.test(values.name)));

  useEffect(() => {
    if (!active) return;
    const input = inputs.current[active];
    input?.focus({ preventScroll: true });
    input?.closest(".customer-contact-block")?.scrollIntoView({ block: "start", behavior: "instant" });
  }, [active]);

  useLayoutEffect(() => {
    const caret = pendingCaret.current;
    if (active && caret !== null) inputs.current[active]?.setSelectionRange(caret, caret);
    pendingCaret.current = null;
  });

  function select(field: Field | null) {
    setActive(field);
    setShift(null);
  }

  function advance(field: Field) {
    select(field === "name" ? "email" : field === "email" ? "phone" : null);
    if (field === "phone") inputs.current.phone?.blur();
  }

  function handleKeyClick(event: MouseEvent<HTMLButtonElement>) {
    if (!active || disabled) return;
    const key = event.currentTarget.value;
    const input = inputs.current[active];
    if (!input) return;
    const { value, selectionStart, selectionEnd } = input;
    const edit = editKioskField(active, value, selectionStart ?? value.length, selectionEnd ?? value.length, key);
    input.focus({ preventScroll: true });
    if (!edit) return;
    if (edit.value === value) input.setSelectionRange(edit.caret, edit.caret);
    else pendingCaret.current = edit.caret;
    onChange[active](edit.value);
    setShift(null);
  }

  const keyButton = (key: string) => (
    <button key={key} type="button" value={key} onClick={handleKeyClick}>{key === " " ? "Space" : key}</button>
  );
  const backspace = (
    <button type="button" value="Backspace" aria-label="Backspace" title="Backspace" onClick={handleKeyClick}>
      <Delete aria-hidden />
    </button>
  );

  return (
    <div className={styles.contact}>
      <div className={styles.fields}>
        {fields.map(field => (
          <div key={field} className={styles.field}>
            <label htmlFor={`kiosk-${field}`}>{labels[field]}</label>
            <input
              id={`kiosk-${field}`}
              ref={el => { inputs.current[field] = el ?? undefined; }}
              type={field === "phone" ? "tel" : "text"}
              inputMode="none"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              disabled={disabled}
              maxLength={field === "phone" ? 14 : limits[field]}
              value={field === "phone" ? formatKioskPhone(values.phone) : values[field]}
              onFocus={() => select(field)}
              onClick={() => select(field)}
              onChange={e => onChange[field](field === "phone" ? formatKioskPhone(phoneDigits(e.target.value)) : e.target.value)}
              onKeyDown={e => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  advance(field);
                } else if (e.key === "Escape") {
                  select(null);
                  e.currentTarget.blur();
                }
              }}
            />
            {values[field] && (
              <button type="button" disabled={disabled} title={`Clear ${field}`} aria-label={`Clear ${field}`}
                onClick={() => { onChange[field](""); inputs.current[field]?.focus({ preventScroll: true }); }}>
                <X size={20} aria-hidden />
              </button>
            )}
          </div>
        ))}
      </div>
      {active && (
        <fieldset className={styles.keyboard} disabled={disabled} aria-label={`${labels[active]} keyboard`}
          onPointerDown={e => e.preventDefault()}>
          {active === "phone" ? (
            <div className={styles.numbers}>
              {Array.from("123456789", keyButton)}
              {backspace}
              {keyButton("0")}
              <button type="button" className={styles.next} onClick={() => advance(active)}>Done <Check aria-hidden /></button>
            </div>
          ) : (
            <>
              {letterRows.map((row, index) => (
                <div className={styles.row} key={row}>
                  {index === 3 && <button type="button" aria-label="Shift" title="Shift" aria-pressed={uppercase}
                    onClick={() => setShift(!uppercase)}><ArrowBigUp aria-hidden /></button>}
                  {Array.from(uppercase ? row.toUpperCase() : row, keyButton)}
                  {index === 3 && backspace}
                </div>
              ))}
              <div className={styles.row}>
                {active === "name" ? ["'", "-", ".", " "].map(keyButton) : ["@", ".", "_", "-", "+", ".com"].map(keyButton)}
                <button type="button" className={styles.next} onClick={() => advance(active)}>Next <ArrowRight aria-hidden /></button>
              </div>
            </>
          )}
        </fieldset>
      )}
    </div>
  );
}
