"use client";

import { useEffect } from "react";

type DiscoCelebrationProps = {
  burstKey: number;
};

const DISCO_COLORS = ["#ff5145", "#ffd15a", "#3cebd1", "#ff8ac8", "#ffffff"];

export function DiscoCelebration({ burstKey }: DiscoCelebrationProps) {
  useEffect(() => {
    if (!burstKey || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }

    let cancelled = false;
    const timers: number[] = [];

    void import("canvas-confetti").then(({ default: confetti }) => {
      if (cancelled) return;
      const density = window.innerWidth < 640 ? 0.72 : 1;

      const sideBurst = (originX: number, angle: number) =>
        confetti({
          particleCount: Math.round(96 * density),
          angle,
          spread: 58,
          startVelocity: 62,
          decay: 0.93,
          gravity: 0.9,
          drift: originX < 0.5 ? 0.35 : -0.35,
          ticks: 250,
          scalar: 1.12,
          origin: { x: originX, y: 0.82 },
          colors: DISCO_COLORS,
          shapes: ["square", "circle"],
          disableForReducedMotion: true,
          zIndex: 1300,
        });

      timers.push(
        window.setTimeout(() => {
          if (cancelled) return;
          sideBurst(0.03, 58);
          sideBurst(0.97, 122);
        }, 180),
        window.setTimeout(() => {
          if (cancelled) return;
          confetti({
            particleCount: Math.round(64 * density),
            spread: 108,
            startVelocity: 34,
            decay: 0.94,
            gravity: 0.7,
            ticks: 230,
            scalar: 0.95,
            origin: { x: 0.5, y: 0.12 },
            colors: DISCO_COLORS,
            shapes: ["square"],
            disableForReducedMotion: true,
            zIndex: 1300,
          });
        }, 520),
      );
    });

    return () => {
      cancelled = true;
      timers.forEach(window.clearTimeout);
    };
  }, [burstKey]);

  if (!burstKey) return null;

  return <span className="disco-entry-flash" aria-hidden="true" key={burstKey} />;
}
