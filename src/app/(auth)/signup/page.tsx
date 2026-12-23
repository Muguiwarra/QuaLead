import { getI18n } from "@/i18n/server";
import { signup } from "../actions";
import { AuthForm } from "../auth-form";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t.auth.signUp };
}

export default async function SignupPage() {
  const { t } = await getI18n();
  return (
    <>
      <h1 className="mb-6 text-xl font-semibold">{t.auth.signupTitle}</h1>
      <AuthForm mode="signup" action={signup} />
    </>
  );
}
