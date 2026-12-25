import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { ExtensionLink } from "@/components/extension-link";
import { SupabaseHealthBanner } from "@/components/supabase-health-banner";
import { FeedbackProvider } from "@/components/ui/feedback";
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

const THEME_SCRIPT = `try {
  var isDark = localStorage.getItem("theme") === "dark";
  document.documentElement.classList.toggle("dark", isDark);
  document.documentElement.style.colorScheme = isDark ? "dark" : "light";
} catch (e) {
  document.documentElement.style.colorScheme = "light";
}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        {/* Runs before first paint so the saved theme never flashes. html carries suppressHydrationWarning because this script edits its class. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col">
        <FeedbackProvider>
          <SupabaseHealthBanner />
          <ExtensionLink />
          {children}
        </FeedbackProvider>
      </body>
    </html>
  );
}
