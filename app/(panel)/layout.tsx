import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { logout } from "../(auth)/actions";

export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b border-zinc-200 bg-white">
        <nav className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3 text-sm">
          <Link href="/books" className="font-semibold">Book Music</Link>
          <Link href="/books" className="text-zinc-600 hover:text-zinc-900">Kütüphane</Link>
          <Link href="/characters" className="text-zinc-600 hover:text-zinc-900">Karakterler</Link>
          <Link href="/books/upload" className="text-zinc-600 hover:text-zinc-900">Kitap yükle</Link>
          <Link href="/logs" className="text-zinc-600 hover:text-zinc-900">Loglar ve Maliyet</Link>
          <span className="ml-auto text-zinc-400">{user.email}</span>
          <form action={logout}>
            <button className="btn-secondary" type="submit">Çıkış</button>
          </form>
        </nav>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 p-4">{children}</main>
    </div>
  );
}
