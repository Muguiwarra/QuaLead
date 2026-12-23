import Link from "next/link";
import { LanguageSwitcher } from "@/components/language-switcher";
import { getI18n } from "@/i18n/server";

export default async function Home() {
  const { t } = await getI18n();
  return (
    <main className="mx-auto flex max-w-3xl flex-1 flex-col justify-center px-6 py-24">
      <div className="mb-10 flex items-center justify-between">
        <span className="text-lg font-semibold tracking-tight">{t.common.appName}</span>
        <LanguageSwitcher />
      </div>
      <p className="text-sm font-medium text-emerald-700">{t.landing.eyebrow}</p>
      <h1 className="mt-3 text-4xl font-semibold tracking-tight sm:text-5xl">{t.landing.title}</h1>
      <p className="mt-5 text-lg text-zinc-600">{t.landing.subtitle}</p>
      <div className="mt-8 flex gap-3">
        <Link href="/signup" className="btn-primary px-5 py-2.5">{t.landing.ctaSignup}</Link>
        <Link href="/login" className="btn px-5 py-2.5">{t.landing.ctaLogin}</Link>
      </div>
    </main>
  );
}
