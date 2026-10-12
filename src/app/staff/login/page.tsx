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
    try {
      const response = await fetch("/api/staff/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(body.error ?? "Could not sign in");
        return;
      }
      try {
        window.localStorage.setItem("onpar-staff-session-change", String(Date.now()));
      } catch { /* Storage can be unavailable on locked-down kiosks. */ }
      const next = new URLSearchParams(window.location.search).get("next");
      window.location.href = next?.startsWith("/staff") ? next : "/staff";
    } catch {
      setError("Could not sign in. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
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
        <p>Enter your individual employee PIN.</p>
        <label>
          Employee PIN
          <input
            type="password"
            inputMode="numeric"
            autoComplete="current-password"
            maxLength={4}
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 4))}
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
