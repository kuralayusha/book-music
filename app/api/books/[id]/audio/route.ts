import { NextResponse } from "next/server";
import { requireUserFromRequest } from "@/lib/supabase/request";
import { hasActiveRun } from "@/lib/pipeline/runner";
import { launchRun } from "@/lib/pipeline/launch";
import { estimateAudio, parseAudioSteps } from "@/lib/audio/estimate";
import { parseMusicBackend, parseSfxBackend, type AudioMusicBackend, type AudioSfxBackend } from "@/lib/audio";

async function authorize(request: Request, id: string) {
  const auth = await requireUserFromRequest(request);
  if (!auth) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };

  const { data: book } = await auth.supabase
    .from("book_music_books")
    .select("id, status")
    .eq("id", id)
    .maybeSingle();
  if (!book) return { error: NextResponse.json({ error: "Book not found" }, { status: 404 }) };
  return { supabase: auth.supabase, user: auth.user, book };
}

function providersFrom(search: URLSearchParams, body?: { music?: string; emotionMusic?: string; sfx?: string }) {
  const music = parseMusicBackend(body?.music ?? search.get("music"));
  return {
    music,
    emotionMusic: parseMusicBackend(body?.emotionMusic ?? search.get("emotionMusic") ?? music),
    sfx: parseSfxBackend(body?.sfx ?? search.get("sfx")),
  };
}

function missingKeys(
  music: AudioMusicBackend,
  emotionMusic: AudioMusicBackend,
  sfx: AudioSfxBackend,
  steps: string[] | null,
) {
  const needsTheme = !steps || steps.includes("theme");
  const needsEmotion = !steps || steps.includes("emotion_themes");
  const needsSfx = !steps || steps.includes("ambience");
  const needFal =
    (needsTheme && music === "fal") || (needsEmotion && emotionMusic === "fal") || (needsSfx && sfx === "fal");
  const needEleven =
    (needsTheme && music === "elevenlabs") ||
    (needsEmotion && emotionMusic === "elevenlabs") ||
    (needsSfx && sfx === "elevenlabs");
  if (needFal && !process.env.FAL_KEY) return "FAL_KEY ayarlı değil (.env.local).";
  if (needEleven && !process.env.ELEVENLABS_API_KEY) return "ELEVENLABS_API_KEY ayarlı değil (.env.local).";
  return null;
}

export async function GET(request: Request, ctx: RouteContext<"/api/books/[id]/audio">) {
  const { id } = await ctx.params;
  const auth = await authorize(request, id);
  if (auth.error) return auth.error;
  const search = new URL(request.url).searchParams;
  const only = parseAudioSteps(search.get("only"));
  const providers = providersFrom(search);
  return NextResponse.json(await estimateAudio(id, { only, ...providers }));
}

export async function POST(request: Request, ctx: RouteContext<"/api/books/[id]/audio">) {
  const { id } = await ctx.params;
  const auth = await authorize(request, id);
  if (auth.error) return auth.error;
  if (auth.book.status !== "ready") {
    return NextResponse.json({ error: "Önce kitabın metin işlemi tamamlanmalı." }, { status: 409 });
  }
  if (await hasActiveRun(id)) {
    return NextResponse.json({ error: "Bu kitapta zaten bir işlem çalışıyor." }, { status: 409 });
  }

  const search = new URL(request.url).searchParams;
  const body = (await request.json().catch(() => ({}))) as {
    only?: string | null;
    music?: string;
    emotionMusic?: string;
    sfx?: string;
  };
  const only = parseAudioSteps(body.only ?? search.get("only"));
  const providers = providersFrom(search, body);
  const keyError = missingKeys(providers.music, providers.emotionMusic, providers.sfx, only);
  if (keyError) return NextResponse.json({ error: keyError }, { status: 500 });

  const { data: last } = await auth.supabase
    .from("book_music_pipeline_runs")
    .select("status")
    .eq("book_id", id)
    .eq("kind", "audio")
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const reset = !only && last?.status !== "failed";

  const run = await launchRun(id, auth.user.id, {
    kind: "audio",
    reset,
    only: only ?? undefined,
    providers,
  });
  return NextResponse.json(run);
}
