export function formatUsd(value: number | string | null | undefined, digits = 4) {
  if (value === null || value === undefined) return "—";
  return `$${Number(value).toFixed(digits)}`;
}

export function formatNumber(value: number | string | null | undefined) {
  if (value === null || value === undefined) return "—";
  return Number(value).toLocaleString("tr-TR");
}

export function formatMs(value: number | null | undefined) {
  if (value === null || value === undefined) return "—";
  if (value < 1000) return `${value} ms`;
  if (value < 60_000) return `${(value / 1000).toFixed(1)} sn`;
  return `${Math.floor(value / 60_000)} dk ${Math.round((value % 60_000) / 1000)} sn`;
}

export function formatEta(ms: number | null | undefined) {
  if (ms === null || ms === undefined) return null;
  if (ms < 60_000) return "1 dakikadan az kaldı";
  const minutes = Math.round(ms / 60_000);
  return minutes < 60 ? `yaklaşık ${minutes} dk kaldı` : `yaklaşık ${Math.floor(minutes / 60)} sa ${minutes % 60} dk kaldı`;
}

export function formatDate(value: string | null | undefined) {
  if (!value) return "—";
  return new Date(value).toLocaleString("tr-TR", { dateStyle: "short", timeStyle: "medium" });
}

export const BOOK_STATUS_LABELS: Record<string, string> = {
  uploaded: "Yüklendi",
  queued: "Sırada",
  processing: "İşleniyor",
  ready: "Hazır",
  failed: "Hata / durdu",
};

export const STEP_STATUS_LABELS: Record<string, string> = {
  pending: "Bekliyor",
  running: "Çalışıyor",
  done: "Tamamlandı",
  skipped: "Atlandı (önceden tamam)",
  failed: "Hata",
};

/** Display-only: joins hard-wrapped prose lines; stored text is untouched. */
export function displayParagraph(text: string) {
  const lines = text.split("\n");
  if (lines.length < 2) return text;
  const avg = lines.reduce((n, l) => n + l.length, 0) / lines.length;
  return avg > 45 ? lines.map((l) => l.trim()).join(" ") : text;
}
