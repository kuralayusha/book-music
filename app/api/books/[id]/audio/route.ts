import { NextResponse } from "next/server";
import { requireUserFromRequest } from "@/lib/supabase/request";
import { hasActiveRun } from "@/lib/pipeline/runner";
import { launchRun } from "@/lib/pipeline/launch";
import { estimateAudio, parseAudioSteps } from "@/lib/audio/estimate";
import { reuseBlockedReason } from "@/lib/audio/scopes";
import type { MusicIdentity } from "@/lib/ai/schemas";

async function authorize(request: Request, id: string) {
  const auth = await requireUserFromRequest(request);
  if (!auth) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };

  const { data: book } = await auth.supabase
    .from("book_music_books")
    .select("id, status, music_identity")
    .eq("id", id)
    .maybeSingle();
  if (!book) return { error: NextResponse.json({ error: "Book not found" }, { status: 404 }) };
  return { supabase: auth.supabase, user: auth.user, book };
}

export async function GET(request: Request, ctx: RouteContext<"/api/books/[id]/audio">) {
  const { id } = await ctx.params;
  const auth = await authorize(request, id);
  if (auth.error) return auth.error;
  const search = new URL(request.url).searchParams;
  const only = parseAudioSteps(search.get("only"));
  const force = search.get("force") === "1" || search.get("force") === "true";
  return NextResponse.json(await estimateAudio(id, { only, force }));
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
  if (!process.env.ELEVENLABS_API_KEY) {
    return NextResponse.json({ error: "ELEVENLABS_API_KEY ayarlı değil (.env.local)." }, { status: 500 });
  }

  const search = new URL(request.url).searchParams;
  const body = (await request.json().catch(() => ({}))) as { only?: string | null; force?: boolean };
  const only = parseAudioSteps(body.only ?? search.get("only"));
  const force = body.force !== false;
  const identity = (auth.book.music_identity ?? null) as MusicIdentity | null;
  const blocked = reuseBlockedReason(only, identity);
  if (blocked) return NextResponse.json({ error: blocked }, { status: 400 });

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
    force,
    providers: { music: "elevenlabs", emotionMusic: "elevenlabs", sfx: "elevenlabs" },
  });
  return NextResponse.json(run);
}
