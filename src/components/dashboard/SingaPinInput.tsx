"use client";

import { useRef } from "react";
import { SINGA_CODE_LENGTH } from "@/lib/reservations/codes";
import { cn } from "@/lib/utils";

type Props = {
  value: string;
  onChange: (code: string) => void;
  disabled?: boolean;
};

export function SingaPinInput({ value, onChange, disabled }: Props) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const chars = value
    .replace(/[^a-zA-Z0-9]/g, "")
    .toUpperCase()
    .slice(0, SINGA_CODE_LENGTH)
    .split("");
  while (chars.length < SINGA_CODE_LENGTH) chars.push("");

  function update(nextChars: string[]) {
    onChange(nextChars.join("").replace(/[^a-zA-Z0-9]/g, "").toUpperCase());
  }

  function onCharChange(index: number, char: string) {
    const clean = char.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
    const next = [...chars];
    if (clean.length > 1) {
      const pasted = clean.slice(0, SINGA_CODE_LENGTH);
      onChange(pasted);
      const focusIdx = Math.min(pasted.length, SINGA_CODE_LENGTH - 1);
      refs.current[focusIdx]?.focus();
      return;
    }
    next[index] = clean;
    update(next);
    if (clean && index < SINGA_CODE_LENGTH - 1) {
      refs.current[index + 1]?.focus();
    }
  }

  function onKeyDown(index: number, key: string) {
    if (key === "Backspace" && !chars[index] && index > 0) {
      refs.current[index - 1]?.focus();
    }
  }

  return (
    <div className="singa-pin-input" aria-label="Singa 4-character room code">
      {chars.map((char, index) => (
        <input
          key={index}
          ref={(el) => {
            refs.current[index] = el;
          }}
          type="text"
          inputMode="text"
          autoComplete="off"
          autoCapitalize="characters"
          maxLength={SINGA_CODE_LENGTH}
          className={cn("singa-pin-slot", char && "filled")}
          value={char}
          disabled={disabled}
          onChange={(e) => onCharChange(index, e.target.value)}
          onKeyDown={(e) => onKeyDown(index, e.key)}
          aria-label={`Code character ${index + 1}`}
        />
      ))}
    </div>
  );
}
