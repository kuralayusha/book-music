"use server";

import { requireUser } from "@/lib/supabase/server";

export async function saveProgress(bookId: string, sceneIdx: number) {
  const { supabase, user } = await requireUser();
  await supabase.from("book_music_reading_progress").upsert({
    user_id: user.id,
    book_id: bookId,
    scene_idx: sceneIdx,
    updated_at: new Date().toISOString(),
  });
}
