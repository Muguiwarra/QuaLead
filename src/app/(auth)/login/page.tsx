import { getI18n } from "@/i18n/server";
import { login } from "../actions";
import { AuthForm } from "../auth-form";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t.auth.login };
}

export default async function LoginPage() {
  const { t } = await getI18n();
  return (
    <>
      <h1 className="mb-6 text-xl font-semibold">{t.auth.loginTitle}</h1>
      <AuthForm mode="login" action={login} />
    </>
  );
}
