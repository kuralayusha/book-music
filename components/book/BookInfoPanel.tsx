import Link from "next/link";
import type { BookStats, Distribution } from "@/lib/book-stats";
import { formatNumber } from "@/lib/format";
import { AMBIENCE_BEDS, OTHER_LOCATION, WEATHER_LABELS } from "@/lib/ai/ambience";
import { qualityChecks } from "@/lib/quality";

const LOCATION_COLORS = [
  "bg-sky-500",
  "bg-amber-500",
  "bg-emerald-500",
  "bg-violet-500",
  "bg-rose-500",
  "bg-teal-500",
  "bg-orange-500",
  "bg-indigo-500",
  "bg-lime-500",
  "bg-pink-500",
  "bg-cyan-600",
  "bg-yellow-600",
];

/** Stable colour per major location (by its rank in the book); "other" stays grey. */
export function locationColors(stats: BookStats) {
  const colors = new Map(stats.locations.map((l, i) => [l.slug, LOCATION_COLORS[i % LOCATION_COLORS.length]]));
  return (slug: string | null) => (!slug ? "bg-zinc-200" : slug === OTHER_LOCATION ? "bg-zinc-400" : colors.get(slug) ?? "bg-zinc-400");
}

function Bars({ items, labels }: { items: Distribution; labels?: Record<string, string> }) {
  if (!items.length) return <p className="text-xs text-zinc-400">Veri yok</p>;
  return (
    <ul className="flex flex-col gap-1">
      {items.map((d) => (
        <li key={d.key} className="flex items-center gap-2 text-xs">
          <span className="w-24 truncate">{labels?.[d.key] ?? d.key}</span>
          <span className="h-1.5 flex-1 overflow-hidden rounded bg-zinc-100">
            <span className="block h-full bg-zinc-700" style={{ width: `${Math.round(d.share * 100)}%` }} />
          </span>
          <span className="w-12 text-right tabular-nums text-zinc-500">{d.count} · %{Math.round(d.share * 100)}</span>
        </li>
      ))}
    </ul>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{title}</h3>
      {children}
    </section>
  );
}

const bedLabels = Object.fromEntries(Object.entries(AMBIENCE_BEDS).map(([k, v]) => [k, v.label]));

export function BookInfoPanel({ bookId, stats, currentScene }: { bookId: string; stats: BookStats; currentScene?: number }) {
  const p = stats.profile;
  const color = locationColors(stats);
  const total = stats.scenes.reduce((n, s) => n + s.paragraphs, 0) || 1;
  return (
    <div className="flex flex-col gap-5 text-sm">
      <Section title="Bölünme">
        <dl className="grid grid-cols-2 gap-2">
          {[
            ["Paragraf (chunk)", stats.paragraphCount],
            ["Sahne", stats.sceneCount],
            ["Bölüm", stats.chapterCount],
            ["Ana mekân", stats.locations.length],
          ].map(([label, value]) => (
            <div key={label as string} className="rounded-md bg-zinc-50 p-2">
              <dt className="text-xs text-zinc-500">{label}</dt>
              <dd className="text-lg font-semibold tabular-nums">{formatNumber(value as number)}</dd>
            </div>
          ))}
        </dl>
        <p className="text-xs text-zinc-500">Sahne başına ortalama {stats.avgParagraphsPerScene.toFixed(1)} paragraf</p>
      </Section>

      {stats.legacyScenes > 0 ? (
        <p className="text-xs text-amber-800">Bu kitap eski (duygu tabanlı) formatta; mekân ve hava için baştan işle.</p>
      ) : (
        <Section title="Mekân şeridi (sahneye tıkla)">
          <div className="flex h-6 gap-px">
            {stats.scenes.map((s) => (
              <Link
                key={s.idx}
                href={`/books/${bookId}/read?scene=${s.idx}`}
                title={`Sahne ${s.idx + 1}${s.locationName ? ` · ${s.locationName}` : ""}${s.weather && s.weather !== "none" ? ` · ${WEATHER_LABELS[s.weather]}` : ""}`}
                className={`relative rounded-sm ${color(s.location)} ${s.idx === currentScene ? "outline-2 outline-offset-1 outline-zinc-900" : "opacity-80 hover:opacity-100"}`}
                style={{ flexGrow: s.paragraphs / total, minWidth: 2 }}
              >
                {s.weather && s.weather !== "none" && <span className="absolute inset-x-0 top-0 h-1 rounded-t-sm bg-zinc-900/60" />}
              </Link>
            ))}
          </div>
          <p className="text-xs text-zinc-500">Genişlik = sahne uzunluğu · renk = mekân · üst çizgi = hava sesi</p>
        </Section>
      )}

      {stats.locations.length > 0 && (
        <Section title="Ana mekânlar">
          <ul className="flex flex-col gap-0.5 text-xs">
            {stats.locations.map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className={`size-2 shrink-0 rounded-full ${color(l.slug)}`} />
                  <span className="truncate">{l.name}</span>
                  {l.hasSound && (
                    <span className="text-zinc-400" title={l.layers.join(" · ")}>♪</span>
                  )}
                </span>
                <span className="tabular-nums text-zinc-500">{l.scenes} sahne · %{Math.round(l.share * 100)}</span>
              </li>
            ))}
            {stats.otherShare > 0 && (
              <li className="flex items-center justify-between gap-2 text-zinc-500">
                <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-zinc-400" />Diğer yerler</span>
                <span className="tabular-nums">%{Math.round(stats.otherShare * 100)}</span>
              </li>
            )}
          </ul>
        </Section>
      )}

      {stats.weather.length > 0 && (
        <Section title="Hava sesi">
          <Bars items={stats.weather} labels={WEATHER_LABELS} />
        </Section>
      )}

      {stats.beds.length > 0 && (
        <Section title="Arka plan katmanları">
          <Bars items={stats.beds} labels={bedLabels} />
          <p className="text-xs text-zinc-500">AI mekân katmanları + katalog/hava yedekleri. İç mekân %{Math.round(stats.indoorShare * 100)}.</p>
        </Section>
      )}

      {p && (
        <Section title="Kitap profili">
          <dl className="flex flex-col gap-1 text-xs">
            <div><dt className="inline text-zinc-500">Tür: </dt><dd className="inline">{p.genre.join(", ")}</dd></div>
            <div><dt className="inline text-zinc-500">Ton: </dt><dd className="inline">{p.tone.join(", ")}</dd></div>
            <div><dt className="inline text-zinc-500">Dönem: </dt><dd className="inline">{p.era}</dd></div>
            <div><dt className="inline text-zinc-500">Evren: </dt><dd className="inline">{p.world.fantastical ? "Fantastik" : "Gerçekçi"}</dd></div>
            <div><dt className="inline text-zinc-500">Tema: </dt><dd className="inline">{p.centralTheme}</dd></div>
          </dl>
        </Section>
      )}

      {(() => {
        const warnings = qualityChecks(stats).filter((c) => c.level === "warn");
        return (
          <Section title="Kalite">
            {warnings.length ? (
              <ul className="flex flex-col gap-0.5 text-xs text-amber-800">
                {warnings.map((w) => <li key={w.id}>! {w.title}</li>)}
              </ul>
            ) : (
              <p className="text-xs text-emerald-700">Otomatik kontrollerde uyarı yok.</p>
            )}
          </Section>
        );
      })()}

      <Link href={`/books/${bookId}`} className="text-xs text-zinc-500 underline">Kalite raporu, işlem adımları ve maliyet</Link>
    </div>
  );
}
