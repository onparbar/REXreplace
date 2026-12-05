import { notFound } from "next/navigation";
import { BufferStartPreview } from "@/components/dashboard/BufferStartPreview";

export const dynamic = "force-dynamic";

export default function BufferOverridePreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <BufferStartPreview />;
}
