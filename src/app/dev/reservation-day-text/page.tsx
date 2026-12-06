import { notFound } from "next/navigation";
import { ReservationDayTextPreview } from "@/components/checkin/ReservationDayTextPreview";

export const dynamic = "force-dynamic";

export default function ReservationDayTextPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <ReservationDayTextPreview />;
}
