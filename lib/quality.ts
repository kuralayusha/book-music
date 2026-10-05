import type { BookStats } from "@/lib/book-stats";

export type QualityCheck = {
  id: string;
  level: "ok" | "warn" | "info";
  title: string;
  detail: string;
};

const pct = (x: number) => `%${Math.round(x * 100)}`;

export type AudioQualityInput = {
  hasTheme: boolean;
  /** Labels of beds scenes need but that have no ready track. */
  missingBeds: string[];
  /** Scene transitions where the place sound changes. */
  bedChanges: number;
};

/** Cheap, model-free sanity checks on a processed book. */
export function qualityChecks(stats: BookStats, audio?: AudioQualityInput): QualityCheck[] {
  const checks: QualityCheck[] = [];
  const scenes = stats.scenes;
  const n = scenes.length;
  if (!n) return checks;

  const largest = scenes.reduce((m, s) => (s.paragraphs > m.paragraphs ? s : m), scenes[0]);
  const largestShare = largest.paragraphs / Math.max(1, stats.paragraphCount);
  checks.push(
    n >= 3 && largestShare > 0.3
      ? { id: "largest_scene", level: "warn", title: "Çok büyük sahne", detail: `Sahne ${largest.idx + 1} tek başına kitabın büyük kısmını kaplıyor (${pct(largestShare)}); içinde mekân değişimi kaçmış olabilir.` }
      : { id: "largest_scene", level: "ok", title: "Sahne büyüklükleri dengeli", detail: `En büyük sahne: ${pct(largestShare)} (Sahne ${largest.idx + 1}).` },
  );

  const tiny = scenes.filter((s) => s.paragraphs < 3).length;
  if (n >= 5 && tiny / n > 0.3) {
    checks.push({ id: "fragmented", level: "warn", title: "Çok parçalı", detail: `3 paragraftan kısa sahne oranı ${pct(tiny / n)}; ses çok sık değişir.` });
  }

  if (stats.legacyScenes) {
    checks.push({ id: "legacy", level: "warn", title: "Eski analiz formatı", detail: `${stats.legacyScenes} sahne eski (duygu tabanlı) formatta; "Baştan işle" ile mekân ve hava bilgisi çıkarılır.` });
    return checks;
  }

  const majors = stats.locations.length;
  checks.push(
    majors < 2 && n >= 6
      ? { id: "major_locations", level: "warn", title: "Ana mekân az", detail: `Profil yalnızca ${majors} ana mekân çıkardı; çoğu sahne katalog sesine düşer.` }
      : majors > 15
        ? { id: "major_locations", level: "warn", title: "Ana mekân çok", detail: `${majors} ana mekân var; tek seferlik yerler listeye girmiş olabilir.` }
        : { id: "major_locations", level: "ok", title: "Ana mekânlar", detail: `${majors} ana mekân, ${stats.locations.filter((l) => l.hasSound).length} tanesinin kendi sesi var.` },
  );

  const unused = stats.locations.filter((l) => l.scenes === 0);
  if (unused.length) {
    checks.push({ id: "unused_locations", level: "info", title: "Profildeki mekânlar sahnelerde yok", detail: unused.map((l) => l.name).join(", ") });
  }

  if (stats.infoSceneCount >= 4 && stats.otherShare > 0.5) {
    checks.push({ id: "other_share", level: "warn", title: "Sahnelerin çoğu ana mekân dışında", detail: `Metnin ${pct(stats.otherShare)} kadarı "diğer" mekânlarda geçiyor; ana mekân listesi eksik olabilir.` });
  }

  if (n >= 4) {
    const rate = stats.weatherChanges / (n - 1);
    if (rate > 0.4) {
      checks.push({ id: "weather_churn", level: "warn", title: "Hava çok sık değişiyor", detail: `Sahne geçişlerinde hava değişme oranı ${pct(rate)}.` });
    }
  }

  if (audio) {
    checks.push(
      audio.hasTheme
        ? { id: "theme", level: "ok", title: "Ana tema hazır", detail: "Okuyucuda müzik çalar." }
        : { id: "theme", level: "info", title: "Tema yok", detail: "Ses bölümünden müzik üretilebilir." },
    );
    if (audio.missingBeds.length) {
      checks.push({
        id: "missing_ambience",
        level: "warn",
        title: "Eksik arka plan sesi",
        detail: `Sahnelerde kullanılan ama üretilmemiş sesler: ${audio.missingBeds.join(", ")}.`,
      });
    } else if (n >= 3) {
      const rate = audio.bedChanges / (n - 1);
      checks.push(
        rate > 0.6
          ? { id: "ambience_churn", level: "warn", title: "Arka plan çok sık değişiyor", detail: `Sahne geçişlerinde değişme oranı ${pct(rate)}.` }
          : { id: "ambience_churn", level: "ok", title: "Arka plan sakin", detail: `Sahne geçişlerinde değişme oranı ${pct(rate)}.` },
      );
    }
  }

  return checks;
}
