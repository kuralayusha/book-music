import { login } from "../actions";
import { AuthForm } from "../AuthForm";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { error, message, next } = await searchParams;
  return (
    <AuthForm
      mode="login"
      action={login}
      error={typeof error === "string" ? error : undefined}
      message={typeof message === "string" ? message : undefined}
      next={typeof next === "string" ? next : undefined}
    />
  );
}
