// Offline use is switched off for now. Restore these with the components below.
// import { InstallPrompt } from "@/components/pwa/InstallPrompt";
// import { OfflineNavigation } from "@/components/pwa/OfflineNavigation";
// import { RegisterServiceWorker } from "@/components/pwa/RegisterServiceWorker";
import { RemoveServiceWorker } from "@/components/pwa/RemoveServiceWorker";
import { AuthProvider } from "@/lib/auth-context";
import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

const geist = localFont({
  src: "../assets/fonts/geist-latin.woff2",
  variable: "--font-geist",
  weight: "100 900",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Alfurqan Pay | School accounts",
  description:
    "Student payments, receipts, and school accounts for Alfurqan International Academy.",
  icons: {
    icon: "/logo.png",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${geist.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col bg-[#F8FAFC] text-slate-900 font-sans">
        <AuthProvider>
          {children}
          {/* Offline use is switched off for now: <RegisterServiceWorker /><OfflineNavigation /><InstallPrompt /> */}
          <RemoveServiceWorker />
        </AuthProvider>
      </body>
    </html>
  );
}
