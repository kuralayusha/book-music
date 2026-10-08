"use client";

import Link from "next/link";
import { useState } from "react";
import type { CharacterTier } from "@/lib/characters/names";

const TIER_LABEL: Record<CharacterTier, string> = {
  protagonist: "Ana karakter",
  major: "Ana kadro",
  supporting: "Yan karakter",
  minor: "Kısa görünüş",
};

export type ListedCharacter = {
  id: string;
  canonical_name: string;
  tier: CharacterTier;
  importance: number;
  voice: string | null;
};

export type ListedWork = {
  id: string;
  canonical_title: string;
  author: string | null;
  books: { id: string; title: string }[];
  characters: ListedCharacter[];
};

function CharacterLinks({ characters }: { characters: ListedCharacter[] }) {
  return (
    <ul className="flex flex-col gap-1">
      {characters.map((c) => (
        <li key={c.id}>
          <Link href={`/characters/${c.id}`} className="text-sm hover:underline">
            {c.canonical_name}
            <span className="ml-2 text-xs text-zinc-400">{TIER_LABEL[c.tier]}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function WorkList({ works }: { works: ListedWork[] }) {
  const [showMinor, setShowMinor] = useState(false);

  return (
    <div className="flex flex-col gap-4">
      {works.map((work) => {
        const lead = work.characters.filter((c) => c.tier === "protagonist" || c.tier === "major");
        const supporting = work.characters.filter((c) => c.tier === "supporting");
        const minor = work.characters.filter((c) => c.tier === "minor");
        return (
          <section key={work.id} className="card flex flex-col gap-3">
            <div>
              <h2 className="font-semibold">{work.canonical_title} karakterleri</h2>
              {work.author && <p className="text-xs text-zinc-500">{work.author}</p>}
              <p className="mt-1 text-xs text-zinc-500">
                Bildiği ciltler: {work.books.map((b) => b.title).join(" · ") || "—"}
              </p>
            </div>
            {lead.length > 0 && <CharacterLinks characters={lead} />}
            {supporting.length > 0 && (
              <div>
                <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-zinc-400">Yan karakterler</h3>
                <CharacterLinks characters={supporting} />
              </div>
            )}
            {minor.length > 0 && (
              <div>
                {showMinor ? (
                  <>
                    <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-zinc-400">Kısa görünüşler</h3>
                    <CharacterLinks characters={minor} />
                  </>
                ) : (
                  <button className="text-xs text-zinc-500 underline" type="button" onClick={() => setShowMinor(true)}>
                    Tümünü göster ({minor.length} kısa görünüş)
                  </button>
                )}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
