import Link from "next/link";

type Props = {
  mode: "login" | "signup";
  action: (formData: FormData) => Promise<void>;
  error?: string;
  message?: string;
  next?: string;
};

export function AuthForm({ mode, action, error, message, next }: Props) {
  const isLogin = mode === "login";
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold">Book Music</h1>
        <p className="text-sm text-zinc-500">{isLogin ? "Giriş yap" : "Hesap oluştur"}</p>
      </div>
      {error && <p className="rounded-md bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      {message && <p className="rounded-md bg-green-50 p-2 text-sm text-green-700">{message}</p>}
      <form action={action} className="flex flex-col gap-3">
        {next && <input type="hidden" name="next" value={next} />}
        <input className="input" name="email" type="email" placeholder="E-posta" required autoComplete="email" />
        <input
          className="input"
          name="password"
          type="password"
          placeholder="Şifre"
          required
          minLength={6}
          autoComplete={isLogin ? "current-password" : "new-password"}
        />
        <button className="btn" type="submit">{isLogin ? "Giriş yap" : "Kayıt ol"}</button>
      </form>
      <p className="text-sm text-zinc-500">
        {isLogin ? (
          <>Hesabın yok mu? <Link className="underline" href="/signup">Kayıt ol</Link></>
        ) : (
          <>Zaten hesabın var mı? <Link className="underline" href="/login">Giriş yap</Link></>
        )}
      </p>
    </main>
  );
}
