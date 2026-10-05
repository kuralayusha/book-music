"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

const REFRESH_DEBOUNCE_MS = 500;
/** Safety net in case the realtime connection drops. */
const FALLBACK_POLL_MS = 15_000;
const TOAST_MS = 6000;
const BUSY = new Set(["processing", "queued", "running"]);

type Props = {
  /** Watch one book; without it, every book of the signed-in user (RLS limits rows). */
  bookId?: string;
  /** Poll as a fallback only while something is running. */
  active: boolean;
  /** Status to watch for the completion toast, e.g. the book or the audio run status. */
  status?: string | null;
  /** Toast text per final status. */
  messages?: Partial<Record<string, string>>;
};

/** Refreshes the server-rendered page whenever pipeline rows of the book change. */
export function LiveProgress({ bookId, active, status, messages }: Props) {
  const router = useRouter();
  const [toast, setToast] = useState<{ text: string; failed: boolean } | null>(null);
  const [previous, setPrevious] = useState(status);

  useEffect(() => {
    const supabase = createClient();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => router.refresh(), REFRESH_DEBOUNCE_MS);
    };
    const bookFilter = bookId ? { filter: `book_id=eq.${bookId}` } : {};
    const channel = supabase
      .channel(`live-progress-${bookId ?? "library"}-${crypto.randomUUID()}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "book_music_pipeline_steps", ...bookFilter }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "book_music_pipeline_runs", ...bookFilter }, refresh)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "book_music_books", ...(bookId ? { filter: `id=eq.${bookId}` } : {}) },
        refresh,
      )
      .subscribe();
    return () => {
      clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [bookId, router]);

  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => router.refresh(), FALLBACK_POLL_MS);
    return () => clearInterval(id);
  }, [active, router]);

  if (status !== previous) {
    setPrevious(status);
    const text = status ? messages?.[status] : undefined;
    if (previous && status && BUSY.has(previous) && !BUSY.has(status) && text) {
      setToast({ text, failed: status === "failed" });
    }
  }

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(id);
  }, [toast]);

  if (!toast) return null;
  return (
    <div
      role="status"
      className={`fixed bottom-4 right-4 z-50 rounded-md px-4 py-3 text-sm shadow-lg ${
        toast.failed ? "bg-red-600 text-white" : "bg-zinc-900 text-white"
      }`}
    >
      {toast.text}
    </div>
  );
}
