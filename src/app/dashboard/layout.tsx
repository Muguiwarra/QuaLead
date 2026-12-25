import Link from "next/link";
import { Suspense } from "react";
import { LanguageSwitcher } from "@/components/language-switcher";
import { NavLink } from "@/components/nav-link";
import { getI18n } from "@/i18n/server";
import { env } from "@/lib/env";
import { getCurrentSeller } from "@/lib/seller";

async function Nav() {
  const { t } = await getI18n();
  return (
    <>
      <NavLink href="/dashboard">{t.nav.orders}</NavLink>
      <NavLink href="/dashboard/leads">{t.nav.leads}</NavLink>
      <NavLink href="/dashboard/conversations">{t.nav.inbox}</NavLink>
      <NavLink href="/dashboard/products">{t.nav.products}</NavLink>
      <NavLink href="/dashboard/fields">{t.nav.fields}</NavLink>
      <NavLink href="/dashboard/templates">{t.nav.templates}</NavLink>
      <NavLink href="/dashboard/settings">{t.nav.settings}</NavLink>
      <NavLink href="/dashboard/api-docs">{t.nav.api}</NavLink>
    </>
  );
}

async function AccountArea() {
  const [{ seller, email }, { t }] = await Promise.all([getCurrentSeller(), getI18n()]);
  const isAdmin = !!email && env.adminEmails().includes(email.toLowerCase());
  return (
    <>
      {isAdmin && <Link href="/admin" className="text-sm font-medium text-violet-700 hover:underline">{t.nav.admin}</Link>}
      <span className="hidden truncate text-sm text-zinc-500 lg:inline">{seller.store_name}</span>
      <LanguageSwitcher />
      <form action="/auth/signout" method="post">
        <button className="text-sm whitespace-nowrap text-zinc-500 hover:text-zinc-900">{t.common.signOut}</button>
      </form>
    </>
  );
}

async function Banners() {
  const [{ seller }, { t }] = await Promise.all([getCurrentSeller(), getI18n()]);
  if (seller.suspended) {
    return <div className="bg-red-600 px-4 py-2 text-center text-sm text-white">{t.banners.suspended}</div>;
  }
  if (!seller.wa_connected_at) {
    return (
      <div className="bg-amber-100 px-4 py-2 text-center text-sm text-amber-900">
        {t.banners.connectWhatsapp}{" "}
        <Link href="/dashboard/settings#whatsapp" className="font-medium underline">{t.banners.connectNow}</Link>
      </div>
    );
  }
  return null;
}

export default function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
  return (
    <div className="flex min-h-full flex-1 flex-col bg-zinc-50">
      <header className="border-b border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3">
          <Link href="/dashboard" className="font-semibold tracking-tight">Qualead</Link>
          <nav className="flex flex-1 gap-1 overflow-x-auto">
            <Suspense fallback={null}>
              <Nav />
            </Suspense>
          </nav>
          <Suspense fallback={null}>
            <AccountArea />
          </Suspense>
        </div>
      </header>
      <Suspense fallback={null}>
        <Banners />
      </Suspense>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
        <Suspense fallback={null}>{children}</Suspense>
      </main>
    </div>
  );
}
