"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";

export function AdminLoginForm() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(body.error ?? "Sign-in failed");
        return;
      }
      router.replace("/admin");
      router.refresh();
    } catch {
      setError("Could not reach the admin service. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="pricing-admin-login-page">
      <form className="pricing-admin-login" onSubmit={submit}>
        <p className="pricing-admin-kicker">On Par Bookings</p>
        <h1>Pricing admin</h1>
        <p>Enter the admin password to manage booking prices.</p>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
            autoFocus
          />
        </label>
        {error && <p className="pricing-admin-error">{error}</p>}
        <button type="submit" disabled={submitting || password.length === 0}>
          {submitting ? "Signing in..." : "Sign in"}
        </button>
      </form>
    </main>
  );
}
