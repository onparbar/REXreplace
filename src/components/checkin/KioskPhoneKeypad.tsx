"use client";

import { useRef, type KeyboardEvent } from "react";
import { Delete as DeleteIcon } from "lucide-react";

type KioskPhoneKeypadProps = {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  disabled?: boolean;
  compact?: boolean;
  autoFocus?: boolean;
};

const NUMBER_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

export function phoneDigits(value: string) {
  const digits = value.replace(/\D/g, "");
  if (digits.length > 10 && digits.startsWith("1")) {
    return digits.slice(1, 11);
  }
  return digits.slice(0, 10);
}

export function formatKioskPhone(value: string) {
  if (value.includes("@")) return value;

  const digits = phoneDigits(value);
  if (!digits) return "";
  if (digits.length <= 3) return `(${digits}`;
  if (digits.length <= 6) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  }
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

export function KioskPhoneKeypad({
  value,
  onChange,
  label = "Phone number",
  disabled = false,
  compact = false,
  autoFocus = false,
}: KioskPhoneKeypadProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  function refocusDisplay() {
    window.requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true });
    });
  }

  function enterDigit(digit: string) {
    if (disabled) return;
    const nextDigits = `${phoneDigits(value)}${digit}`.slice(0, 10);
    onChange(formatKioskPhone(nextDigits));
    refocusDisplay();
  }

  function removeDigit() {
    if (disabled) return;
    onChange(formatKioskPhone(phoneDigits(value).slice(0, -1)));
    refocusDisplay();
  }

  function clearDigits() {
    if (disabled) return;
    onChange("");
    refocusDisplay();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (disabled) return;
    if (/^\d$/.test(event.key)) {
      event.preventDefault();
      enterDigit(event.key);
      return;
    }
    if (event.key === "Backspace") {
      event.preventDefault();
      removeDigit();
      return;
    }
    if (event.key === "Delete" || event.key === "Escape") {
      event.preventDefault();
      clearDigits();
    }
  }

  return (
    <div
      className={`checkin-keypad${compact ? " compact" : ""}`}
      onKeyDown={handleKeyDown}
    >
      <label className="checkin-keypad-field">
        <span>{label}</span>
        <input
          ref={inputRef}
          type="tel"
          inputMode="none"
          value={formatKioskPhone(value)}
          placeholder="(330) 990-6663"
          autoComplete="off"
          readOnly
          disabled={disabled}
          autoFocus={autoFocus}
          aria-label={label}
        />
      </label>

      <div className="checkin-keypad-grid" role="group" aria-label={`${label} keypad`}>
        {NUMBER_KEYS.map((number) => (
          <button
            type="button"
            className="checkin-keypad-key"
            key={number}
            disabled={disabled || phoneDigits(value).length >= 10}
            onClick={() => enterDigit(number)}
          >
            {number}
          </button>
        ))}
        <button
          type="button"
          className="checkin-keypad-key checkin-keypad-clear"
          disabled={disabled || phoneDigits(value).length === 0}
          onClick={clearDigits}
        >
          Clear
        </button>
        <button
          type="button"
          className="checkin-keypad-key"
          disabled={disabled || phoneDigits(value).length >= 10}
          onClick={() => enterDigit("0")}
        >
          0
        </button>
        <button
          type="button"
          className="checkin-keypad-key checkin-keypad-delete"
          disabled={disabled || phoneDigits(value).length === 0}
          onClick={removeDigit}
          aria-label="Delete last digit"
          title="Delete last digit"
        >
          <DeleteIcon aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
