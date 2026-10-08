import { LiveProgress } from "@/components/LiveProgress";
import { SyncButton } from "@/components/characters/SyncButton";
import { WorkList, type ListedWork } from "@/components/characters/WorkList";
import { STEP_FRIENDLY, type StepName } from "@/lib/pipeline/types";
import type { CharacterTier } from "@/lib/characters/names";
import { createClient } from "@/lib/supabase/server";

export default async function CharactersPage() {
  const supabase = await createClient();
  const [{ data: ready }, { data: workBooks }, { data: works }, { data: characters }, { data: books }, { data: runs }] =
    await Promise.all([
      supabase.from("book_music_books").select("id, title, status").eq("status", "ready"),
      supabase.from("book_music_work_books").select("work_id, book_id"),
      supabase.from("book_music_works").select("id, canonical_title, author").order("canonical_title"),
      supabase
        .from("book_music_characters")
        .select("id, work_id, canonical_name, tier, importance, voice")
        .order("importance", { ascending: false }),
      supabase.from("book_music_books").select("id, title"),
      supabase
        .from("book_music_pipeline_runs")
        .select("id, book_id, status, error")
        .eq("kind", "characters")
        .eq("status", "running")
        .order("started_at", { ascending: false }),
    ]);

  const synced = new Set((workBooks ?? []).map((r) => r.book_id as string));
  const pending = (ready ?? []).filter((b) => !synced.has(b.id)).length;
  const busy = (runs ?? []).length > 0;
  const titleById = new Map((books ?? []).map((b) => [b.id as string, b.title as string]));

  const listed: ListedWork[] = (works ?? []).map((work) => ({
    id: work.id as string,
    canonical_title: work.canonical_title as string,
    author: (work.author as string | null) ?? null,
    books: (workBooks ?? [])
      .filter((wb) => wb.work_id === work.id)
      .map((wb) => ({ id: wb.book_id as string, title: titleById.get(wb.book_id as string) ?? wb.book_id })),
    characters: (characters ?? [])
      .filter((c) => c.work_id === work.id)
      .map((c) => ({
        id: c.id as string,
        canonical_name: c.canonical_name as string,
        tier: c.tier as CharacterTier,
        importance: Number(c.importance) || 0,
        voice: (c.voice as string | null) ?? null,
      })),
  }));

  const { data: runningSteps } = busy
    ? await supabase
        .from("book_music_pipeline_steps")
        .select("step, status, progress, detail, book_id")
        .eq("status", "running")
        .eq("step", "characters")
        .limit(5)
    : { data: [] as { step: string; status: string; progress: number | null; detail: string | null; book_id: string }[] };

  return (
    <div className="flex flex-col gap-4">
      <LiveProgress active={busy} />
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">Karakterler</h1>
          <p className="mt-1 text-sm text-zinc-500">
            Ready kitapları senkronla; aynı eser (dil/başlık fark etmez) tek listede toplanır.
          </p>
        </div>
        <SyncButton pending={pending} ready={ready?.length ?? 0} busy={busy} />
      </div>

      {busy && (
        <div className="card text-sm text-blue-800">
          Karakter çıkarımı sürüyor
          {runningSteps?.[0]?.detail ? `: ${runningSteps[0].detail}` : "…"}
          {runningSteps?.[0]?.step && (
            <span className="text-zinc-500">
              {" "}
              ({STEP_FRIENDLY[runningSteps[0].step as StepName] ?? runningSteps[0].step})
            </span>
          )}
        </div>
      )}

      {pending > 0 && !busy && (
        <p className="text-sm text-zinc-600">{pending} ready kitap henüz senkron değil. Sync ile karakterleri çıkar.</p>
      )}

      {!listed.length ? (
        <div className="card text-sm text-zinc-500">
          {ready?.length
            ? "Henüz karakter yok. Ready kitaplar için Sync’e bas."
            : "Kütüphanede ready kitap yok. Önce bir kitap işle."}
        </div>
      ) : (
        <WorkList works={listed} />
      )}
    </div>
  );
}
