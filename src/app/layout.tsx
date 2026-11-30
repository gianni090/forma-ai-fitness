import type { Metadata } from "next";
import Script from "next/script";
import { themeBootstrap } from "@/lib/theme-preference";
import "./globals.css";

export const metadata: Metadata = {
  title: "Forma — персональный дневник тренировок",
  description: "Персональные программы, дневник тренировок и рекомендации AI.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ru" suppressHydrationWarning>
      <body>
        {children}
        <Script id="forma-theme" strategy="beforeInteractive">{themeBootstrap}</Script>
      </body>
    </html>
  );
}

