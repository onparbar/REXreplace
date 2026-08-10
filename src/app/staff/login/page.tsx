"use client";

import { FormEvent, useState } from "react";
import Image from "next/image";
import { LockKeyhole } from "lucide-react";

export default function StaffLoginPage() {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const response = await fetch("/api/staff/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    const body = (await response.json()) as { error?: string };
    setBusy(false);
    if (!response.ok) {
      setError(body.error ?? "Could not sign in");
      return;
    }
    const next = new URLSearchParams(window.location.search).get("next");
    window.location.href = next?.startsWith("/staff") ? next : "/staff";
  }

  return (
    <main className="staff-login-page">
      <form className="staff-login-panel" onSubmit={submit}>
        <Image
          src="/images/on-par-tap-logo.png"
          alt="On Par"
          width={96}
          height={48}
          priority
        />
        <LockKeyhole size={28} aria-hidden />
        <h1>Staff dashboard</h1>
        <p>Enter the staff access code.</p>
        <label>
          Staff code
          <input
            type="password"
            inputMode="numeric"
            autoComplete="current-password"
            maxLength={4}
            value={code}
            onChange={(event) => setCode(event.target.value)}
            autoFocus
          />
        </label>
        {error && <p className="form-error">{error}</p>}
        <button type="submit" className="btn primary" disabled={busy || code.length !== 4}>
          {busy ? "Checking..." : "Open dashboard"}
        </button>
      </form>
    </main>
  );
}
