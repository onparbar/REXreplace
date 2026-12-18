import type { Metadata } from "next";
import { Suspense } from "react";
import { Geist, Geist_Mono, Outfit } from "next/font/google";
import { KioskControls } from "@/components/checkin/KioskControls";
import { AdsConsent } from "@/components/ads/AdsConsent";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const outfit = Outfit({
  variable: "--font-outfit",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL("https://onparbookings.com"),
  title: "Make a Reservation",
  description: "Book private karaoke rooms at On Par Entertainment",
  alternates: {
    canonical: "/",
  },
  icons: {
    icon: "/images/on-par-tap-handle-black.png?v=2",
    shortcut: "/images/on-par-tap-handle-black.png?v=2",
    apple: "/images/on-par-tap-handle-black.png?v=2",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${outfit.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-[var(--bg)] text-[var(--text)]">
        <Suspense fallback={null}><KioskControls /></Suspense>
        {children}
        <Suspense fallback={null}><AdsConsent /></Suspense>
      </body>
    </html>
  );
}
