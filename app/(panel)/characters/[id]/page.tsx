import Link from "next/link";
import { notFound } from "next/navigation";
import type { UIMessage } from "ai";
import { CharacterChat } from "@/components/characters/CharacterChat";
import { createClient } from "@/lib/supabase/server";

export default async function CharacterChatPage({ params }: PageProps<"/characters/[id]">) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: character } = await supabase
    .from("book_music_characters")
    .select("id, canonical_name, voice, work_id")
    .eq("id", id)
    .maybeSingle();
  if (!character) notFound();

  const [{ data: work }, { data: links }, { data: rows }] = await Promise.all([
    supabase.from("book_music_works").select("canonical_title").eq("id", character.work_id).maybeSingle(),
    supabase.from("book_music_character_books").select("book_id, role, book:book_music_books(title)").eq("character_id", id),
    supabase
      .from("book_music_character_messages")
      .select("id, role, content, created_at")
      .eq("character_id", id)
      .order("created_at"),
  ]);

  const volumes = (links ?? []).map((row) => {
    const book = (Array.isArray(row.book) ? row.book[0] : row.book) as { title: string } | null;
    return book?.title ?? "kitap";
  });

  const initialMessages: UIMessage[] = (rows ?? []).map((row) => ({
    id: row.id as string,
    role: row.role as "user" | "assistant",
    parts: [{ type: "text", text: row.content as string }],
  }));

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/characters" className="text-xs text-zinc-500 hover:underline">
          ← Karakterler
        </Link>
        <h1 className="mt-1 text-xl font-semibold">{character.canonical_name}</h1>
        {work?.canonical_title && <p className="text-sm text-zinc-500">{work.canonical_title}</p>}
        <p className="mt-2 text-xs text-zinc-500">
          Bildiği ciltler: {volumes.join(" · ") || "—"}
        </p>
      </div>
      <CharacterChat characterId={id} name={character.canonical_name} initialMessages={initialMessages} />
    </div>
  );
}
