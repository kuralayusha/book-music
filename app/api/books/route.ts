import { NextResponse } from "next/server";
import { requireUserFromRequest } from "@/lib/supabase/request";
import { createBookUploadForUser, type CreateBookInput } from "@/lib/books/create-upload";

export async function POST(request: Request) {
  const auth = await requireUserFromRequest(request);
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await request.json().catch(() => null)) as Partial<CreateBookInput> | null;
  if (!body) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });

  const result = await createBookUploadForUser(auth.supabase, auth.user, {
    title: String(body.title ?? ""),
    author: body.author ?? null,
    fileName: String(body.fileName ?? ""),
    size: Number(body.size ?? 0),
    contentHash: String(body.contentHash ?? ""),
    force: Boolean(body.force),
  });

  if (!result.ok) {
    if ("duplicateOf" in result) {
      return NextResponse.json({ error: "duplicate", duplicateOf: result.duplicateOf }, { status: 409 });
    }
    return NextResponse.json({ error: result.error }, { status: 400 });
  }

  return NextResponse.json({
    bookId: result.bookId,
    path: result.path,
    token: result.token,
    contentType: result.contentType,
  });
}
