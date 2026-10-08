import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { AudioMusicBackend, AudioSfxBackend } from "@/lib/audio/types";

export type PipelineContext = {
  runId: string | null;
  bookId: string;
  userId: string;
  providers?: { music: AudioMusicBackend; emotionMusic: AudioMusicBackend; sfx: AudioSfxBackend };
  /** Re-generate audio even if a matching track already exists. */
  force?: boolean;
};

export type LogLevel = "debug" | "info" | "warn" | "error";

export async function logEvent(
  ctx: PipelineContext,
  step: string | null,
  level: LogLevel,
  message: string,
  data?: unknown,
) {
  const prefix = `[book-music:${ctx.bookId.slice(0, 8)}${step ? `:${step}` : ""}]`;
  (level === "error" ? console.error : level === "warn" ? console.warn : console.log)(
    prefix,
    message,
    data ?? "",
  );

  const { error } = await createAdminClient()
    .from("book_music_events")
    .insert({
      run_id: ctx.runId,
      book_id: ctx.bookId,
      user_id: ctx.userId,
      step,
      level,
      message,
      data: data === undefined ? null : JSON.parse(JSON.stringify(data)),
    });
  if (error) console.error(prefix, "failed to write event", error.message);
}
