import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { hasActiveRun, userHasActiveTextRun } from "@/lib/pipeline/runner";
import { updateBook } from "@/lib/pipeline/data";
import { launchRun } from "@/lib/pipeline/launch";

export async function POST(request: Request, ctx: RouteContext<"/api/books/[id]/process">) {
  const { id } = await ctx.params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: book } = await supabase
    .from("book_music_books")
    .select("id, status")
    .eq("id", id)
    .maybeSingle();
  if (!book) return NextResponse.json({ error: "Book not found" }, { status: 404 });

  if (await hasActiveRun(id)) {
    return NextResponse.json({ error: "Bu kitap zaten işleniyor." }, { status: 409 });
  }

  const reset = new URL(request.url).searchParams.get("reset") === "1";
  if (await userHasActiveTextRun(user.id, id)) {
    if (reset) {
      return NextResponse.json(
        { error: "Başka bir kitabın işlenmesi sürüyor; baştan işlemeyi o bitince başlat." },
        { status: 409 },
      );
    }
    await updateBook(id, { status: "queued", error: null });
    return NextResponse.json({ queued: true });
  }

  const run = await launchRun(id, user.id, { kind: "text", reset });
  return NextResponse.json(run);
}
