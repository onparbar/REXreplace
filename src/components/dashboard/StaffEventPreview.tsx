"use client";
import { useState } from "react";
import { StaffBookingModal } from "./StaffBookingModal";

const day = new Date("2026-12-09T16:00:00Z");
const defaults = { resourceCode: "P", startsAt: day.toISOString(), durationHours: 1 };
export function StaffEventPreview() {
  const [open, setOpen] = useState(true);
  return <main className="buffer-start-preview"><h1>Staff event timing preview</h1>
    <button type="button" className="btn" onClick={() => setOpen(true)}>Open event form</button>
    <StaffBookingModal open={open} day={day} defaults={defaults} onClose={() => setOpen(false)} onCreated={() => undefined} previewOnly />
  </main>;
}
