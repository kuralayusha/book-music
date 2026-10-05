import { signup } from "../actions";
import { AuthForm } from "../AuthForm";

export default async function SignupPage({ searchParams }: PageProps<"/signup">) {
  const { error } = await searchParams;
  return (
    <AuthForm
      mode="signup"
      action={signup}
      error={typeof error === "string" ? error : undefined}
    />
  );
}
