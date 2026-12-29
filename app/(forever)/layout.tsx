import { ThemeProvider } from "@/components/theme-provider";
import { ThemeToggle } from "@/components/theme-toggle";
import { Toaster } from "@/components/ui/sonner";
import { Analytics } from "@vercel/analytics/next";
import type { Metadata } from "next";
import { Alegreya_Sans, Cinzel } from "next/font/google";
import Link from "next/link";
import "../globals.css";
import "./forever.css";

// This page has its own look (see forever.css): a humanist sans for text,
// engraved capitals for titles.
const bodyFont = Alegreya_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "700"],
  variable: "--font-sans",
});
const displayFont = Cinzel({
  subsets: ["latin"],
  weight: ["500", "700"],
  variable: "--font-display",
});

export const metadata: Metadata = {
  title: "Forever",
  description: "Nos persos WoW : qui joue quoi, et à quel niveau.",
  robots: { index: false, follow: false },
};

export default function ForeverLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // 18px base: the shared components are sized for a wide monospace font.
    <html
      lang="fr"
      className={`${bodyFont.variable} ${displayFont.variable} text-[18px]`}
      suppressHydrationWarning
    >
      <body className="forever min-h-screen flex flex-col antialiased">
        <ThemeProvider
          attribute="class"
          defaultTheme="dark"
          enableSystem
          disableTransitionOnChange
        >
          <header className="border-b">
            <div className="container mx-auto flex h-12 items-center justify-between px-4 sm:px-6 lg:px-8">
              <Link href="/" className="text-xs text-muted-foreground hover:text-foreground">
                ← stellam.dev
              </Link>
              <ThemeToggle />
            </div>
          </header>
          <main className="flex-1 container mx-auto px-4 sm:px-6 lg:px-8 py-8">
            {children}
          </main>
          <Toaster />
        </ThemeProvider>
        <Analytics />
      </body>
    </html>
  );
}
