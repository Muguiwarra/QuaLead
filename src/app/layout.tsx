import type { Metadata } from "next";
import { Geist, Geist_Mono, IBM_Plex_Sans_Arabic } from "next/font/google";
import { Suspense } from "react";
import { I18nProvider } from "@/i18n/client";
import { dirOf } from "@/i18n/config";
import { getI18n } from "@/i18n/server";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });
const arabic = IBM_Plex_Sans_Arabic({ variable: "--font-arabic", subsets: ["arabic"], weight: ["400", "500", "600", "700"] });

export const metadata: Metadata = {
  title: { default: "Qualead", template: "%s · Qualead" },
  description: "WhatsApp AI order confirmation & lead qualification for e-commerce sellers",
};

/** Reads the language (cookie / Accept-Language) and sets direction for everything below. */
async function LocaleRoot({ children }: { children: React.ReactNode }) {
  const { locale, t } = await getI18n();
  return (
    <I18nProvider locale={locale} t={t}>
      <div lang={locale} dir={dirOf(locale)} className="flex min-h-full flex-1 flex-col">
        {children}
      </div>
    </I18nProvider>
  );
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="fr" className={`${geistSans.variable} ${geistMono.variable} ${arabic.variable} h-full`} suppressHydrationWarning>
      <body className="flex min-h-full flex-col font-sans">
        <Suspense fallback={null}>
          <LocaleRoot>{children}</LocaleRoot>
        </Suspense>
      </body>
    </html>
  );
}
