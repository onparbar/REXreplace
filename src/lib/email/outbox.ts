import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";

const OUTBOX_DIR = join(process.cwd(), ".data", "outbox");

export type OutboxEmail = {
  id: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  createdAt: string;
};

export function saveEmailToOutbox(
  to: string,
  subject: string,
  text: string,
  html: string,
): OutboxEmail {
  mkdirSync(OUTBOX_DIR, { recursive: true });
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const email: OutboxEmail = {
    id,
    to,
    subject,
    text,
    html,
    createdAt: new Date().toISOString(),
  };
  writeFileSync(join(OUTBOX_DIR, `${id}.json`), JSON.stringify(email, null, 2));
  console.info(`[email] Saved to outbox: .data/outbox/${id}.json → ${to}`);
  return email;
}

export function listOutboxEmails(): OutboxEmail[] {
  if (!existsSync(OUTBOX_DIR)) return [];
  return readdirSync(OUTBOX_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) =>
      JSON.parse(readFileSync(join(OUTBOX_DIR, f), "utf8")) as OutboxEmail,
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
