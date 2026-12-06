import type { Metadata } from "next";
import { AddTimeClient } from "@/components/checkin/AddTimeClient";

export const metadata: Metadata = { title: "Add Karaoke Time | On Par", robots: { index: false, follow: false }, referrer: "no-referrer" };
export default async function Page({ searchParams }: { searchParams: Promise<{ id?: string; token?: string }> }) {
  const params = await searchParams;
  return <AddTimeClient reservationId={typeof params.id === "string" ? params.id : ""} token={typeof params.token === "string" ? params.token : ""} />;
}
