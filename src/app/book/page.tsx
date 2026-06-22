import Link from "next/link";
import { BookingForm } from "@/components/book/BookingForm";

export default function BookPage() {
  return (
    <div className="page-shell">
      <nav className="top-nav">
        <Link href="/">← Home</Link>
        <Link href="/dashboard">Staff calendar</Link>
      </nav>
      <BookingForm />
    </div>
  );
}
