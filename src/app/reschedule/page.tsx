import type { Metadata } from "next";
import Image from "next/image";
import { VENUE_HOME_URL, VENUE_LOGO_URL } from "@/lib/constants";
import { RebookRoom } from "./RebookRoom";
import styles from "./rebook.module.css";

export const metadata: Metadata = {
  title: "Reschedule karaoke | On Par Entertainment",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function ReschedulePage() {
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div className={styles.width}>
          <a href={VENUE_HOME_URL}>
            <Image src={VENUE_LOGO_URL} alt="On Par Entertainment" width={110} height={60} unoptimized />
          </a>
          <h1>Reschedule karaoke</h1>
          <p>Choose a new date and time. Your hour is already paid for.</p>
        </div>
      </header>
      <div className={styles.width}><RebookRoom /></div>
    </main>
  );
}
