"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

type OutboxEmail = {
  id: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  createdAt: string;
};

export default function DevEmailsPage() {
  const [emails, setEmails] = useState<OutboxEmail[]>([]);
  const [selected, setSelected] = useState<OutboxEmail | null>(null);

  useEffect(() => {
    fetch("/api/dev/emails")
      .then((r) => r.json())
      .then((b) => {
        setEmails(b.emails ?? []);
        if (b.emails?.[0]) setSelected(b.emails[0]);
      });
  }, []);

  return (
    <div className="page-shell">
      <nav className="top-nav">
        <Link href="/">← Home</Link>
        <span>Dev email outbox</span>
      </nav>
      <header className="book-header">
        <h1>Booking emails (local test)</h1>
        <p className="section-note">
          Emails are saved here when Resend is not configured. Use this outbox
          to review the guest confirmation and check-in instructions.
        </p>
      </header>
      <ul className="room-list">
        {emails.map((e) => (
          <li key={e.id}>
            <button
              type="button"
              className="room-card"
              style={{ cursor: "pointer", width: "100%" }}
              onClick={() => setSelected(e)}
            >
              <div className="room-card-body">
                <h3>{e.subject}</h3>
                <p>
                  To: {e.to} · {new Date(e.createdAt).toLocaleString()}
                </p>
              </div>
            </button>
          </li>
        ))}
      </ul>
      {selected && (
        <section className="book-checkout">
          <h2>{selected.subject}</h2>
          <pre style={{ whiteSpace: "pre-wrap", fontSize: "0.85rem" }}>
            {selected.text}
          </pre>
          <div dangerouslySetInnerHTML={{ __html: selected.html }} />
        </section>
      )}
    </div>
  );
}
