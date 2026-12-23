import Link from "next/link";
import { Suspense } from "react";
import { LanguageSwitcher } from "@/components/language-switcher";
import { NavLink } from "@/components/nav-link";
import { getI18n } from "@/i18n/server";
import { requireAdmin } from "@/lib/admin";

async function AdminGate({ children }: { children: React.ReactNode }) {
  await requireAdmin();
  return <>{children}</>;
}

async function AdminNav() {
  const { t } = await getI18n();
  return (
    <>
      <nav className="flex flex-1 gap-1 [&_a]:text-violet-100 [&_a:hover]:bg-violet-900">
        <NavLink href="/admin">{t.admin.sellers}</NavLink>
      </nav>
      <LanguageSwitcher />
      <Link href="/dashboard" className="text-sm text-violet-200 hover:text-white">{t.nav.myStore}</Link>
    </>
  );
}

export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <div className="flex min-h-full flex-1 flex-col bg-zinc-50">
      <header className="border-b border-violet-200 bg-violet-950 text-white">
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3">
          <Link href="/admin" className="font-semibold tracking-tight">Qualead <span className="text-violet-300">Admin</span></Link>
          <Suspense fallback={<div className="flex-1" />}>
            <AdminNav />
          </Suspense>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
        <Suspense fallback={null}>
          <AdminGate>{children}</AdminGate>
        </Suspense>
      </main>
    </div>
  );
}
