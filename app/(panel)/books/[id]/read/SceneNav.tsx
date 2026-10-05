"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

type SceneOption = { idx: number; label: string };

export function SceneKeyboardNav({ bookId, sceneIdx, total }: { bookId: string; sceneIdx: number; total: number }) {
  const router = useRouter();
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName)) return;
      if (e.key === "ArrowRight" && sceneIdx < total - 1) router.push(`/books/${bookId}/read?scene=${sceneIdx + 1}`);
      if (e.key === "ArrowLeft" && sceneIdx > 0) router.push(`/books/${bookId}/read?scene=${sceneIdx - 1}`);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [bookId, sceneIdx, total, router]);
  return null;
}

export function SceneSelect({ bookId, sceneIdx, options }: { bookId: string; sceneIdx: number; options: SceneOption[] }) {
  const router = useRouter();
  return (
    <select
      className="input w-auto max-w-56 py-1 text-xs"
      value={sceneIdx}
      onChange={(e) => router.push(`/books/${bookId}/read?scene=${e.target.value}`)}
      aria-label="Sahne seç"
    >
      {options.map((o) => (
        <option key={o.idx} value={o.idx}>{o.label}</option>
      ))}
    </select>
  );
}
