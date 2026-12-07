import { notFound } from "next/navigation";
import { StaffEventPreview } from "@/components/dashboard/StaffEventPreview";
export const dynamic = "force-dynamic";
export default function StaffEventPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <StaffEventPreview />;
}
