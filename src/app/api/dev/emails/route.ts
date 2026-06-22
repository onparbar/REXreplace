import { NextResponse } from "next/server";
import { listOutboxEmails } from "@/lib/email/outbox";

export async function GET() {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "Not available" }, { status: 404 });
  }
  return NextResponse.json({ emails: listOutboxEmails() });
}
