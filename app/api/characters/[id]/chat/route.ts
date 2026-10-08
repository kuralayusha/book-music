import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  streamText,
  toUIMessageStream,
  type UIMessage,
} from "ai";
import { requireUserFromRequest } from "@/lib/supabase/request";
import { createAdminClient } from "@/lib/supabase/admin";
import { models } from "@/lib/ai/models";
import { CHARACTER_CHAT_SYSTEM } from "@/lib/ai/prompts";
import { retrieveCharacterChunks } from "@/lib/characters/retrieve";
import { lookupGatewayCost, openCallRow, updateCallRow, errorMessage } from "@/lib/ai/tracked";
import type { PipelineContext } from "@/lib/pipeline/context";

export const maxDuration = 60;

function textOf(message: UIMessage) {
  return message.parts
    .filter((p): p is { type: "text"; text: string } => p.type === "text")
    .map((p) => p.text)
    .join("\n")
    .trim();
}

export async function DELETE(request: Request, ctx: RouteContext<"/api/characters/[id]/chat">) {
  const { id } = await ctx.params;
  const auth = await requireUserFromRequest(request);
  if (!auth) return new Response("Unauthorized", { status: 401 });

  const admin = createAdminClient();
  const { data: character } = await admin
    .from("book_music_characters")
    .select("id")
    .eq("id", id)
    .eq("user_id", auth.user.id)
    .maybeSingle();
  if (!character) return new Response("Not found", { status: 404 });

  const { error } = await admin
    .from("book_music_character_messages")
    .delete()
    .eq("character_id", id)
    .eq("user_id", auth.user.id);
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ ok: true });
}

export async function POST(request: Request, ctx: RouteContext<"/api/characters/[id]/chat">) {
  const { id } = await ctx.params;
  const auth = await requireUserFromRequest(request);
  if (!auth) return new Response("Unauthorized", { status: 401 });

  const { messages }: { messages: UIMessage[] } = await request.json();
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const question = lastUser ? textOf(lastUser) : "";
  if (!question) return new Response("Empty message", { status: 400 });

  const admin = createAdminClient();
  const { data: character } = await admin
    .from("book_music_characters")
    .select("id, canonical_name, voice, work_id")
    .eq("id", id)
    .eq("user_id", auth.user.id)
    .maybeSingle();
  if (!character) return new Response("Not found", { status: 404 });

  const { data: links } = await admin
    .from("book_music_character_books")
    .select("book_id, local_name, role, book:book_music_books(title)")
    .eq("character_id", id);
  const volumes = (links ?? []).map((row) => {
    const book = (Array.isArray(row.book) ? row.book[0] : row.book) as { title: string } | null;
    return { bookId: row.book_id as string, title: book?.title ?? "kitap" };
  });
  if (!volumes.length) return new Response("Bu karakterin bağlı kitabı yok.", { status: 409 });

  const pipelineCtx: PipelineContext = {
    runId: null,
    bookId: volumes[0].bookId,
    userId: auth.user.id,
  };

  await admin.from("book_music_character_messages").insert({
    user_id: auth.user.id,
    character_id: id,
    role: "user",
    content: question,
  });

  const chunks = await retrieveCharacterChunks(
    pipelineCtx,
    id,
    question,
    volumes.map((v) => v.bookId),
  );

  const notes = chunks
    .map(
      (c) =>
        `- [${c.bookTitle} / sahne ${c.sceneIdx}] ${c.summary}${c.quote ? ` Alıntı: "${c.quote}"` : ""}`,
    )
    .join("\n");

  const instructions = [
    CHARACTER_CHAT_SYSTEM,
    `Character: ${character.canonical_name}. You are chatting with a reader after the story in the known volumes.`,
    character.voice ? `Personality (lasting traits only, not the current moment): ${character.voice}` : "",
    `KNOWN VOLUMES (finished books you remember; nothing else):\n${volumes.map((v) => `- ${v.title}`).join("\n")}`,
    notes
      ? `SCENE NOTES (past memories to recall if relevant; they already happened):\n${notes}`
      : "SCENE NOTES: (none retrieved for this question)",
  ]
    .filter(Boolean)
    .join("\n\n");

  const callId = await openCallRow(
    { ctx: pipelineCtx, step: "chat", model: models.characterChat, meta: { characterId: id } },
    "generateText",
    1,
    instructions.length + question.length,
  );
  const started = Date.now();

  const result = streamText({
    model: models.characterChat,
    instructions,
    messages: await convertToModelMessages(messages),
    onFinish: async ({ text, usage, providerMetadata, finishReason }) => {
      const generationId =
        (providerMetadata as { gateway?: { generationId?: string } } | undefined)?.gateway?.generationId ?? null;
      await updateCallRow(callId, {
        status: "success",
        generation_id: generationId,
        input_tokens: usage.inputTokens ?? null,
        output_tokens: usage.outputTokens ?? null,
        total_tokens: usage.totalTokens ?? null,
        finish_reason: finishReason,
        duration_ms: Date.now() - started,
        finished_at: new Date().toISOString(),
      });
      if (generationId) await lookupGatewayCost(callId, generationId, 4);
      if (text.trim()) {
        await admin.from("book_music_character_messages").insert({
          user_id: auth.user.id,
          character_id: id,
          role: "assistant",
          content: text.trim(),
        });
      }
    },
    onError: async ({ error }) => {
      await updateCallRow(callId, {
        status: "error",
        error: errorMessage(error),
        duration_ms: Date.now() - started,
        finished_at: new Date().toISOString(),
      });
    },
  });

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({ stream: result.stream }),
  });
}
