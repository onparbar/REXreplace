"use client";

import { useEffect, useRef } from "react";

type RoomCelebrationProps = {
  burstKey: number;
  roomCode: string | null;
};

type KaraokeRoomCode = "DI" | "GR" | "OR" | "P" | "RR";

type Viewport = {
  width: number;
  height: number;
};

type Bubble = {
  x: number;
  startY: number;
  radius: number;
  speed: number;
  drift: number;
  phase: number;
  delay: number;
};

type Sparkle = {
  x: number;
  y: number;
  size: number;
  rotation: number;
  delay: number;
  life: number;
  color: string;
};

type Laser = {
  fromLeft: boolean;
  target: number;
  sweep: number;
  delay: number;
  life: number;
  color: string;
};

type Coin = {
  x: number;
  startY: number;
  radius: number;
  speed: number;
  sway: number;
  phase: number;
  spinSpeed: number;
  delay: number;
};

const ROOM_CODES = new Set<KaraokeRoomCode>(["DI", "GR", "OR", "P", "RR"]);
const DISCO_COLORS = ["#ff5145", "#ffd15a", "#3cebd1", "#ff8ac8", "#ffffff"];
const SPARKLE_COLORS = ["#ffffff", "#dffcff", "#7ceeff", "#ffe8a3"];
const LASER_COLORS = ["#cf71ff", "#57f6e5", "#f0ff75", "#ff67c7"];

function isKaraokeRoomCode(code: string | null): code is KaraokeRoomCode {
  return code !== null && ROOM_CODES.has(code as KaraokeRoomCode);
}

function between(min: number, max: number) {
  return min + Math.random() * (max - min);
}

function clamp(value: number, min = 0, max = 1) {
  return Math.min(max, Math.max(min, value));
}

function startDiscoConfetti(canvas: HTMLCanvasElement) {
  let cancelled = false;
  const timers: number[] = [];
  let reset: (() => void) | undefined;

  void import("canvas-confetti").then(({ default: confetti }) => {
    if (cancelled) return;

    const fire = confetti.create(canvas, { resize: true });
    const density = window.innerWidth < 640 ? 0.72 : 1;
    reset = fire.reset;

    const sideBurst = (originX: number, angle: number) =>
      fire({
        particleCount: Math.round(96 * density),
        angle,
        spread: 58,
        startVelocity: 62,
        decay: 0.93,
        gravity: 0.9,
        drift: originX < 0.5 ? 0.35 : -0.35,
        ticks: 180,
        scalar: 1.12,
        origin: { x: originX, y: 0.82 },
        colors: DISCO_COLORS,
        shapes: ["square", "circle"],
        disableForReducedMotion: true,
      });

    timers.push(
      window.setTimeout(() => {
        if (cancelled) return;
        sideBurst(0.03, 58);
        sideBurst(0.97, 122);
      }, 60),
      window.setTimeout(() => {
        if (cancelled) return;
        fire({
          particleCount: Math.round(64 * density),
          spread: 108,
          startVelocity: 34,
          decay: 0.94,
          gravity: 0.7,
          ticks: 165,
          scalar: 0.95,
          origin: { x: 0.5, y: 0.12 },
          colors: DISCO_COLORS,
          shapes: ["square"],
          disableForReducedMotion: true,
        });
      }, 300),
    );
  });

  return () => {
    cancelled = true;
    timers.forEach(window.clearTimeout);
    reset?.();
  };
}

function createBubbles(viewport: Viewport): Bubble[] {
  const count = viewport.width < 640 ? 24 : 38;
  return Array.from({ length: count }, () => ({
    x: between(18, viewport.width - 18),
    startY: viewport.height + between(8, viewport.height * 0.18),
    radius: between(4, viewport.width < 640 ? 11 : 15),
    speed: viewport.height * between(0.42, 0.63),
    drift: between(7, 25),
    phase: between(0, Math.PI * 2),
    delay: between(0, 0.32),
  }));
}

function drawBubbles(
  context: CanvasRenderingContext2D,
  particles: Bubble[],
  elapsed: number,
  viewport: Viewport,
) {
  for (const bubble of particles) {
    const age = elapsed - bubble.delay;
    if (age < 0) continue;

    const y = bubble.startY - bubble.speed * age;
    if (y < -bubble.radius * 2) continue;

    const x = bubble.x + Math.sin(age * 3.1 + bubble.phase) * bubble.drift;
    const entrance = clamp(age / 0.2);
    const exit = clamp((y + bubble.radius * 2) / (viewport.height * 0.18));

    context.save();
    context.globalAlpha = entrance * exit;
    context.shadowColor = "rgba(74, 229, 255, 0.45)";
    context.shadowBlur = 9;
    context.beginPath();
    context.arc(x, y, bubble.radius, 0, Math.PI * 2);
    context.fillStyle = "rgba(61, 210, 236, 0.08)";
    context.fill();
    context.lineWidth = 1.35;
    context.strokeStyle = "rgba(211, 253, 255, 0.88)";
    context.stroke();

    context.shadowBlur = 0;
    context.beginPath();
    context.arc(
      x - bubble.radius * 0.3,
      y - bubble.radius * 0.28,
      bubble.radius * 0.24,
      Math.PI * 1.05,
      Math.PI * 1.72,
    );
    context.lineWidth = 1.1;
    context.strokeStyle = "rgba(255, 255, 255, 0.92)";
    context.stroke();
    context.restore();
  }
}

function createSparkles(viewport: Viewport): Sparkle[] {
  const count = viewport.width < 640 ? 34 : 50;
  return Array.from({ length: count }, (_, index) => ({
    x: between(20, viewport.width - 20),
    y: between(30, viewport.height - 30),
    size: between(5, viewport.width < 640 ? 11 : 15),
    rotation: between(-0.25, 0.25),
    delay: between(0, 1.9) + (index % 4) * 0.03,
    life: between(0.42, 0.68),
    color: SPARKLE_COLORS[index % SPARKLE_COLORS.length],
  }));
}

function drawSparkles(
  context: CanvasRenderingContext2D,
  particles: Sparkle[],
  elapsed: number,
) {
  context.globalCompositeOperation = "lighter";

  for (const sparkle of particles) {
    const progress = (elapsed - sparkle.delay) / sparkle.life;
    if (progress < 0 || progress > 1) continue;

    const pulse = Math.sin(progress * Math.PI);
    const size = sparkle.size * (0.5 + pulse * 0.62);

    context.save();
    context.translate(sparkle.x, sparkle.y);
    context.rotate(sparkle.rotation + progress * 0.24);
    context.globalAlpha = pulse;
    context.shadowColor = sparkle.color;
    context.shadowBlur = size * 1.2;
    context.fillStyle = sparkle.color;
    context.beginPath();
    context.moveTo(0, -size);
    context.lineTo(size * 0.16, -size * 0.16);
    context.lineTo(size, 0);
    context.lineTo(size * 0.16, size * 0.16);
    context.lineTo(0, size);
    context.lineTo(-size * 0.16, size * 0.16);
    context.lineTo(-size, 0);
    context.lineTo(-size * 0.16, -size * 0.16);
    context.closePath();
    context.fill();
    context.restore();
  }

  context.globalCompositeOperation = "source-over";
}

function createLasers(viewport: Viewport): Laser[] {
  const count = viewport.width < 640 ? 7 : 10;
  return Array.from({ length: count }, (_, index) => ({
    fromLeft: index % 2 === 0,
    target: between(0.12, 0.88),
    sweep: between(-0.24, 0.24),
    delay: (index / Math.max(1, count - 1)) * 1.65 + between(0, 0.06),
    life: between(0.36, 0.54),
    color: LASER_COLORS[index % LASER_COLORS.length],
  }));
}

function drawLasers(
  context: CanvasRenderingContext2D,
  particles: Laser[],
  elapsed: number,
  viewport: Viewport,
) {
  context.globalCompositeOperation = "lighter";

  for (const laser of particles) {
    const progress = (elapsed - laser.delay) / laser.life;
    if (progress < 0 || progress > 1) continue;

    const alpha = Math.pow(Math.sin(progress * Math.PI), 1.35);
    const startX = laser.fromLeft ? -30 : viewport.width + 30;
    const endX =
      viewport.width * (laser.target + laser.sweep * (progress - 0.5));

    context.save();
    context.lineCap = "round";
    context.shadowColor = laser.color;
    context.shadowBlur = 20;
    context.globalAlpha = alpha * 0.16;
    context.strokeStyle = laser.color;
    context.lineWidth = 12;
    context.beginPath();
    context.moveTo(startX, viewport.height + 24);
    context.lineTo(endX, -24);
    context.stroke();

    context.shadowBlur = 8;
    context.globalAlpha = alpha * 0.7;
    context.lineWidth = 3.2;
    context.stroke();

    context.shadowBlur = 0;
    context.globalAlpha = alpha * 0.95;
    context.strokeStyle = "rgba(255, 255, 255, 0.92)";
    context.lineWidth = 1;
    context.stroke();
    context.restore();
  }

  context.globalCompositeOperation = "source-over";
}

function createCoins(viewport: Viewport): Coin[] {
  const count = viewport.width < 640 ? 25 : 38;
  return Array.from({ length: count }, () => ({
    x: between(18, viewport.width - 18),
    startY: between(-viewport.height * 0.32, -18),
    radius: between(7, viewport.width < 640 ? 11 : 14),
    speed: viewport.height * between(0.42, 0.65),
    sway: between(8, 28),
    phase: between(0, Math.PI * 2),
    spinSpeed: between(5.5, 9.5),
    delay: between(0, 0.32),
  }));
}

function drawCoins(
  context: CanvasRenderingContext2D,
  particles: Coin[],
  elapsed: number,
  viewport: Viewport,
) {
  for (const coin of particles) {
    const age = elapsed - coin.delay;
    if (age < 0) continue;

    const y = coin.startY + coin.speed * age;
    if (y > viewport.height + coin.radius * 2) continue;

    const x = coin.x + Math.sin(age * 2.6 + coin.phase) * coin.sway;
    const spin = Math.cos(age * coin.spinSpeed + coin.phase);
    const horizontalRadius = coin.radius * (0.2 + Math.abs(spin) * 0.8);
    const entrance = clamp(age / 0.16);
    const exit = clamp(
      (viewport.height + coin.radius * 2 - y) / (viewport.height * 0.13),
    );

    context.save();
    context.translate(x, y);
    context.rotate(Math.sin(age * 2.1 + coin.phase) * 0.18);
    context.globalAlpha = entrance * exit;
    context.shadowColor = "rgba(255, 196, 46, 0.62)";
    context.shadowBlur = 8;

    const face = context.createLinearGradient(
      -horizontalRadius,
      0,
      horizontalRadius,
      0,
    );
    face.addColorStop(0, "#8f5800");
    face.addColorStop(0.32, "#f1b928");
    face.addColorStop(0.58, "#fff0a0");
    face.addColorStop(1, "#b87400");

    context.beginPath();
    context.ellipse(0, 0, horizontalRadius, coin.radius, 0, 0, Math.PI * 2);
    context.fillStyle = face;
    context.fill();
    context.lineWidth = 1.25;
    context.strokeStyle = "#ffe992";
    context.stroke();

    context.shadowBlur = 0;
    context.beginPath();
    context.ellipse(
      0,
      0,
      horizontalRadius * 0.62,
      coin.radius * 0.62,
      0,
      0,
      Math.PI * 2,
    );
    context.lineWidth = 0.85;
    context.strokeStyle = "rgba(125, 72, 0, 0.65)";
    context.stroke();
    context.restore();
  }
}

function startRoomAnimation(
  canvas: HTMLCanvasElement,
  roomCode: Exclude<KaraokeRoomCode, "DI">,
) {
  const canvasContext = canvas.getContext("2d");
  if (!canvasContext) return () => undefined;
  const context: CanvasRenderingContext2D = canvasContext;

  const viewport: Viewport = { width: 0, height: 0 };
  let frameId = 0;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    viewport.width = window.innerWidth;
    viewport.height = window.innerHeight;
    canvas.width = Math.round(viewport.width * dpr);
    canvas.height = Math.round(viewport.height * dpr);
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  resize();
  window.addEventListener("resize", resize);

  const particles =
    roomCode === "OR"
      ? createBubbles(viewport)
      : roomCode === "GR"
        ? createSparkles(viewport)
        : roomCode === "P"
          ? createLasers(viewport)
          : createCoins(viewport);
  const duration = roomCode === "P" ? 2.35 : 3;
  const startedAt = performance.now();

  function render(timestamp: number) {
    const elapsed = (timestamp - startedAt) / 1000;
    context.clearRect(0, 0, viewport.width, viewport.height);
    canvas.style.opacity = String(clamp((duration - elapsed) / 0.18));

    if (roomCode === "OR") {
      drawBubbles(context, particles as Bubble[], elapsed, viewport);
    } else if (roomCode === "GR") {
      drawSparkles(context, particles as Sparkle[], elapsed);
    } else if (roomCode === "P") {
      drawLasers(context, particles as Laser[], elapsed, viewport);
    } else {
      drawCoins(context, particles as Coin[], elapsed, viewport);
    }

    if (elapsed < duration) {
      frameId = window.requestAnimationFrame(render);
    } else {
      context.clearRect(0, 0, viewport.width, viewport.height);
      canvas.style.opacity = "0";
    }
  }

  frameId = window.requestAnimationFrame(render);

  return () => {
    window.cancelAnimationFrame(frameId);
    window.removeEventListener("resize", resize);
    context.clearRect(0, 0, viewport.width, viewport.height);
    canvas.style.opacity = "";
  };
}

export function RoomCelebration({ burstKey, roomCode }: RoomCelebrationProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (
      !burstKey ||
      !isKaraokeRoomCode(roomCode) ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;

    if (roomCode === "DI") {
      return startDiscoConfetti(canvas);
    }

    return startRoomAnimation(canvas, roomCode);
  }, [burstKey, roomCode]);

  if (!burstKey || !isKaraokeRoomCode(roomCode)) return null;

  return (
    <canvas
      ref={canvasRef}
      className="room-entry-effects-canvas"
      data-room-effect={roomCode}
      aria-hidden="true"
      key={`${roomCode}-${burstKey}`}
    />
  );
}
