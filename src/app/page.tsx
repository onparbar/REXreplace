import { Suspense } from "react";
import { CustomerBookingPage } from "@/components/book/CustomerBookingPage";

export default function HomePage() {
  return (
    <Suspense fallback={<div className="customer-shell customer-loading">Loading…</div>}>
      <CustomerBookingPage />
    </Suspense>
  );
}
