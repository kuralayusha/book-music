import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { StatusBadge } from "@/components/StatusBadge";
import { LiveProgress } from "@/components/LiveProgress";
import { STEP_FRIENDLY, type StepName } from "@/lib/pipeline/types";
import type { BookProfile } from "@/lib/ai/schemas";
import { BOOK_STATUS_LABELS, formatNumber, formatUsd } from "@/lib/format";

export default async function LibraryPage() {
  const supabase = await createClient();
  const [{ data: books }, { data: costs }, { data: progress }, { data: themes }] = await Promise.all([
    supabase
      .from("book_music_books")
      .select("id, title, author, status, current_step, paragraph_count, scene_count, profile, created_at")
      .order("created_at", { ascending: false }),
    supabase.from("book_music_cost_by_book").select("book_id, cost_usd"),
    supabase.from("book_music_reading_progress").select("book_id, scene_idx"),
    supabase.from("book_music_audio_tracks").select("book_id").eq("kind", "theme").eq("status", "ready").eq("selected", true),
  ]);
  const withMusic = new Set((themes ?? []).map((t) => t.book_id));
  const costByBook = new Map((costs ?? []).map((c) => [c.book_id, c.cost_usd]));
  const progressByBook = new Map((progress ?? []).map((p) => [p.book_id, p.scene_idx as number]));
  const anyProcessing = (books ?? []).some((b) => b.status === "processing" || b.status === "queued");

  return (
    <div className="flex flex-col gap-4">
      <LiveProgress active={anyProcessing} />
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Kütüphane</h1>
        <Link className="btn" href="/books/upload">Kitap yükle</Link>
      </div>

      {!books?.length ? (
        <div className="card text-sm text-zinc-500">
          Kütüphanen boş. <Link className="underline" href="/books/upload">İlk kitabını yükle.</Link>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {books.map((b) => {
            const profile = b.profile as BookProfile | null;
            const ready = b.status === "ready";
            const read = progressByBook.get(b.id);
            const href = ready ? `/books/${b.id}/read` : `/books/${b.id}`;
            return (
              <div key={b.id} className="card flex flex-col gap-3 transition hover:border-zinc-400">
                <Link href={href} className="flex flex-col gap-1">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="font-semibold leading-snug">{b.title}</h2>
                    <StatusBadge status={b.status} label={BOOK_STATUS_LABELS[b.status]} />
                  </div>
                  {b.author && <p className="text-xs text-zinc-500">{b.author}</p>}
                  {profile?.synopsis && <p className="line-clamp-3 text-xs text-zinc-600">{profile.synopsis}</p>}
                  {b.status === "processing" && b.current_step && (
                    <p className="text-xs text-blue-700">
                      {STEP_FRIENDLY[b.current_step as StepName] ?? b.current_step}…
                    </p>
                  )}
                  {b.status === "queued" && <p className="text-xs text-amber-700">Önceki kitap bitince başlayacak</p>}
                </Link>

                {(profile || withMusic.has(b.id)) && (
                  <div className="flex flex-wrap gap-1">
                    {withMusic.has(b.id) && (
                      <span className="rounded bg-violet-100 px-1.5 py-0.5 text-xs text-violet-800">♪ Müzikli</span>
                    )}
                    {[...(profile?.genre ?? []), ...(profile?.tone ?? [])].slice(0, 5).map((t) => (
                      <span key={t} className="rounded bg-zinc-100 px-1.5 py-0.5 text-xs">{t}</span>
                    ))}
                  </div>
                )}

                <div className="mt-auto flex items-center justify-between text-xs text-zinc-500">
                  <span>
                    {formatNumber(b.paragraph_count)} paragraf · {formatNumber(b.scene_count)} sahne
                  </span>
                  <span>{formatUsd(costByBook.get(b.id) ?? 0, 3)}</span>
                </div>

                {ready && b.scene_count ? (
                  <div className="flex items-center gap-2">
                    <div className="h-1 flex-1 overflow-hidden rounded bg-zinc-200">
                      <div className="h-full bg-zinc-800" style={{ width: `${(((read ?? -1) + 1) / b.scene_count) * 100}%` }} />
                    </div>
                    <Link className="btn-secondary py-1 text-xs" href={href}>
                      {read !== undefined ? `Devam et (${read + 1}/${b.scene_count})` : "Okumaya başla"}
                    </Link>
                  </div>
                ) : null}

                <Link href={`/books/${b.id}`} className="text-xs text-zinc-400 hover:underline">Detay ve loglar</Link>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
