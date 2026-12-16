import type { Metadata } from "next";
import Script from "next/script";
import { Geist, Geist_Mono } from "next/font/google";
import { SupabaseHealthBanner } from "@/components/supabase-health-banner";
import { SmoothScroll } from "@/components/smooth-scroll";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "TrackMe | Work Tracking",
  description: "Track shifts, team activity, and work history with TrackMe.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`dark ${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <Script id="theme-preference" strategy="beforeInteractive">
          {`try {
            const theme = localStorage.getItem("theme");
            const isDark = theme !== "light";
            document.documentElement.classList.toggle("dark", isDark);
            document.documentElement.style.colorScheme = isDark ? "dark" : "light";
          } catch {
            document.documentElement.classList.add("dark");
            document.documentElement.style.colorScheme = "dark";
          }`}
        </Script>
        <SupabaseHealthBanner />
        <SmoothScroll>{children}</SmoothScroll>
      </body>
    </html>
  );
}
