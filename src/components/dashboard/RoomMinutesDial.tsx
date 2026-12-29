"use client";

import { useRef, type CSSProperties } from "react";
import styles from "./RoomDeck.module.css";

export function RoomMinutesDial({ value, min, max, disabled, label, onChange }: {
  value: number; min: number; max: number; disabled: boolean; label: string; onChange: (minutes: number) => void;
}) {
  const drag = useRef<{ y: number; value: number } | null>(null);
  const selected = Math.max(min, Math.min(max, value));
  function change(next: number) { onChange(Math.max(min, Math.min(max, Math.round(next / 5) * 5))); }
  return <div className={styles.dialAssembly}>
    <div className={styles.dial} role="slider" tabIndex={disabled ? -1 : 0} aria-label={label}
      aria-valuemin={min} aria-valuemax={max} aria-valuenow={selected} aria-valuetext={`${selected} minutes`}
      aria-disabled={disabled} title={`${label}: drag up/down or use arrow keys`}
      style={{ "--dial-angle": `${-135 + (selected - min) / Math.max(1, max - min) * 270}deg` } as CSSProperties}
      onPointerDown={e => { if (disabled) return; drag.current = { y: e.clientY, value: selected }; e.currentTarget.setPointerCapture(e.pointerId); onChange(selected); }}
      onPointerMove={e => { if (!disabled && drag.current) change(drag.current.value + (drag.current.y - e.clientY)); }}
      onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
      onLostPointerCapture={() => { drag.current = null; }}
      onKeyDown={e => {
        if (disabled) return;
        if (["ArrowUp", "ArrowRight", "ArrowDown", "ArrowLeft", "Home", "End"].includes(e.key)) {
          e.preventDefault(); change(e.key === "Home" ? min : e.key === "End" ? max : selected + (["ArrowUp", "ArrowRight"].includes(e.key) ? 5 : -5));
        }
      }}>
      <span className={styles.dialCap}><span className={styles.dialNotch} /></span>
    </div>
    <span className={styles.dialReadout}>{selected}<small>MIN</small></span>
  </div>;
}
