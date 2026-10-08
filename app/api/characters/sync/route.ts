import { NextResponse } from "next/server";
import { requireUserFromRequest } from "@/lib/supabase/request";
import { hasActiveRun } from "@/lib/pipeline/runner";
import { launchRun } from "@/lib/pipeline/launch";

export async function POST(request: Request) {
  const auth = await requireUserFromRequest(request);
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { supabase, user } = auth;

  const { data: ready } = await supabase.from("book_music_books").select("id").eq("status", "ready");
  const pending = (ready ?? []).map((b) => b.id as string);

  const started: string[] = [];
  const skipped: string[] = [];
  for (const bookId of pending) {
    if (await hasActiveRun(bookId)) {
      skipped.push(bookId);
      continue;
    }
    await launchRun(bookId, user.id, { kind: "characters" });
    started.push(bookId);
  }

  return NextResponse.json({ started: started.length, skipped: skipped.length, pending: pending.length });
}
