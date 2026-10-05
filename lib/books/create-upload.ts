import type { SupabaseClient, User } from "@supabase/supabase-js";
import { BOOKS_BUCKET, MAX_UPLOAD_BYTES } from "@/lib/constants";

export type CreateBookInput = {
  title: string;
  author?: string | null;
  fileName: string;
  size: number;
  contentHash: string;
  force?: boolean;
};

export type CreateBookResult =
  | { ok: true; bookId: string; path: string; token: string; contentType: string }
  | { ok: false; error: string }
  | { ok: false; duplicateOf: { id: string; title: string } };

const UPLOAD_TYPES: Record<string, string> = {
  txt: "text/plain",
  rtf: "application/rtf",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

export async function createBookUploadForUser(
  // Cookie SSR and JWT clients share the insert/storage API used here.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, "public", any>,
  user: User,
  input: CreateBookInput,
): Promise<CreateBookResult> {
  const title = input.title.trim();
  if (!title) return { ok: false, error: "Başlık gerekli." };
  const ext = input.fileName.toLowerCase().split(".").pop();
  if (!ext || !UPLOAD_TYPES[ext]) {
    return { ok: false, error: "Yalnızca .txt, .rtf, .pdf ve .docx dosyaları destekleniyor." };
  }
  if (input.size <= 0 || input.size > MAX_UPLOAD_BYTES) {
    return { ok: false, error: "Dosya boş veya 50 MB'tan büyük." };
  }

  if (!input.force) {
    const { data: existing } = await supabase
      .from("book_music_books")
      .select("id, title")
      .eq("user_id", user.id)
      .eq("content_hash", input.contentHash)
      .limit(1)
      .maybeSingle();
    if (existing) return { ok: false, duplicateOf: existing };
  }

  const bookId = crypto.randomUUID();
  const path = `${user.id}/${bookId}/source.${ext}`;
  const author = (input.author ?? "").trim() || null;

  const { error: insertError } = await supabase.from("book_music_books").insert({
    id: bookId,
    user_id: user.id,
    title,
    author,
    source_path: path,
    source_type: ext,
    content_hash: input.contentHash,
  });
  if (insertError) return { ok: false, error: insertError.message };

  const { data, error } = await supabase.storage.from(BOOKS_BUCKET).createSignedUploadUrl(path);
  if (error || !data) {
    await supabase.from("book_music_books").delete().eq("id", bookId);
    return { ok: false, error: error?.message ?? "Yükleme adresi oluşturulamadı." };
  }

  return {
    ok: true,
    bookId,
    path: data.path,
    token: data.token,
    contentType: UPLOAD_TYPES[ext],
  };
}
