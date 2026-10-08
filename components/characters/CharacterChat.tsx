"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useMemo, useState } from "react";

type Props = {
  characterId: string;
  name: string;
  initialMessages: UIMessage[];
};

function messageText(message: UIMessage) {
  return message.parts
    .filter((p): p is { type: "text"; text: string } => p.type === "text")
    .map((p) => p.text)
    .join("");
}

export function CharacterChat({ characterId, name, initialMessages }: Props) {
  const transport = useMemo(
    () => new DefaultChatTransport({ api: `/api/characters/${characterId}/chat` }),
    [characterId],
  );
  const { messages, sendMessage, setMessages, status } = useChat({
    messages: initialMessages,
    transport,
  });
  const [input, setInput] = useState("");
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);
  const last = messages.at(-1);
  const lastAssistantEmpty =
    last?.role === "assistant" && !messageText(last).trim();
  const thinking = status === "submitted" || (status === "streaming" && lastAssistantEmpty);
  const busy = status === "submitted" || status === "streaming";

  async function clearHistory() {
    if (busy || clearing || messages.length === 0) return;
    if (!window.confirm(`${name} ile sohbet geçmişi silinsin mi?`)) return;
    setClearing(true);
    setClearError(null);
    try {
      const res = await fetch(`/api/characters/${characterId}/chat`, { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`);
      setMessages([]);
    } catch (err) {
      setClearError(err instanceof Error ? err.message : String(err));
    } finally {
      setClearing(false);
    }
  }

  return (
    <div className="flex min-h-[28rem] flex-col gap-3">
      <div className="flex items-center justify-end">
        <button
          type="button"
          className="btn-secondary"
          disabled={busy || clearing || messages.length === 0}
          onClick={clearHistory}
        >
          {clearing ? "Siliniyor…" : "Geçmişi sil"}
        </button>
      </div>
      {clearError && <p className="text-sm text-red-700">{clearError}</p>}
      <div className="flex flex-1 flex-col gap-3 overflow-y-auto rounded-md border border-zinc-200 bg-zinc-50 p-3">
        {messages.length === 0 && !thinking && (
          <p className="text-sm text-zinc-500">
            {name} ile konuş. Kitaptaki olaylar olmuş bitmiş; sen onunla sohbet eden bir okuyucusun. Yalnızca yüklediğin
            ciltleri bilir.
          </p>
        )}
        {messages.map((message) => {
          const text = messageText(message);
          if (message.role === "assistant" && !text.trim() && thinking) return null;
          return (
            <div
              key={message.id}
              className={`max-w-[85%] rounded-md px-3 py-2 text-sm ${
                message.role === "user" ? "ml-auto bg-zinc-900 text-white" : "bg-white text-zinc-800 shadow-sm"
              }`}
            >
              {text}
            </div>
          );
        })}
        {thinking && (
          <div
            role="status"
            aria-live="polite"
            className="max-w-[85%] rounded-md bg-white px-3 py-2 text-sm text-zinc-500 shadow-sm"
          >
            <span className="inline-flex items-center gap-1">
              {name} düşünüyor
              <span className="inline-flex gap-0.5" aria-hidden>
                <span className="animate-pulse">.</span>
                <span className="animate-pulse [animation-delay:150ms]">.</span>
                <span className="animate-pulse [animation-delay:300ms]">.</span>
              </span>
            </span>
          </div>
        )}
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!input.trim() || busy) return;
          sendMessage({ text: input.trim() });
          setInput("");
        }}
      >
        <input
          className="input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={busy}
          placeholder={`${name} ile yaz…`}
          aria-label={`${name} ile mesaj`}
        />
        <button className="btn" type="submit" disabled={busy || !input.trim()}>
          Gönder
        </button>
      </form>
    </div>
  );
}
