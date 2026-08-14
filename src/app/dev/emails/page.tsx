import { notFound } from "next/navigation";
import DevEmailsClient from "@/components/dev/DevEmailsClient";

export default function DevEmailsPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <DevEmailsClient />;
}
