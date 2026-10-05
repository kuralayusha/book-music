"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { BOOKS_BUCKET } from "@/lib/constants";
import { decodeTxt, normalizeText } from "@/lib/ingest/parse-txt";
import { isRtf, rtfToText } from "@/lib/ingest/parse-rtf";
import { createBookUpload, estimateUpload, type UploadEstimate } from "./actions";

async function sha256(file: File) {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Same decoding as the pipeline, so markup doesn't inflate the estimate.
 * Scanned PDFs have no text yet; their page count drives the OCR estimate.
 */
async function readText(file: File): Promise<{ chars: number; ocrPages?: number }> {
  const bytes = await file.arrayBuffer();
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf")) {
    const { isPdf, pdfToText } = await import("@/lib/ingest/parse-pdf");
    if (!isPdf(bytes)) throw new Error("Dosya geçerli bir PDF değil.");
    const pdf = await pdfToText(bytes);
    return pdf.needsOcr ? { chars: 0, ocrPages: pdf.pages } : { chars: normalizeText(pdf.text).length };
  }
  if (name.endsWith(".docx")) {
    const { isDocx, docxToText } = await import("@/lib/ingest/parse-docx");
    if (!isDocx(bytes)) throw new Error("Dosya geçerli bir DOCX değil.");
    return { chars: normalizeText((await docxToText(bytes)).text).length };
  }
  const text = name.endsWith(".rtf") && isRtf(bytes) ? rtfToText(bytes).text : decodeTxt(bytes).text;
  return { chars: normalizeText(text).length };
}

const usd = (n: number) => `$${n < 0.1 ? n.toFixed(3) : n.toFixed(2)}`;
const usdRange = (r: { low: number; high: number }) => `${usd(r.low)} – ${usd(r.high)}`;
const compact = (n: number) => new Intl.NumberFormat("tr-TR", { notation: "compact", maximumFractionDigits: 1 }).format(n);

function EstimateBox({ estimate }: { estimate: UploadEstimate }) {
  const { steps, scenes } = estimate;
  return (
    <div className="rounded-md border border-zinc-200 bg-zinc-50 p-3 text-sm">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-zinc-600">Tahmini işleme maliyeti</span>
        <span className="text-base font-semibold">{usdRange(estimate.totalUsd)}</span>
      </div>
      <p className="mt-1 text-xs text-zinc-500">
        {estimate.ocr
          ? `Taranmış PDF: ${estimate.ocr.pages} sayfa OCR ile okunacak; metin uzunluğu sayfa sayısından tahmin edildi (~${compact(estimate.chars)} karakter)`
          : `${compact(estimate.chars)} karakter · ~${compact(estimate.tokens)} token`}
        {" · "}{scenes.low}–{scenes.high} sahne bekleniyor
      </p>
      <ul className="mt-2 grid grid-cols-[1fr_auto] gap-x-4 text-xs text-zinc-600">
        {estimate.ocr && <><li>OCR (metin okuma)</li><li className="text-right">{usdRange(estimate.ocr.usd)}</li></>}
        <li>Kitap profili ve ana mekânlar</li><li className="text-right">{usdRange(steps.profile)}</li>
        <li>Sahneler, mekân ve hava</li><li className="text-right">{usdRange(steps.scenes)}</li>
      </ul>
      <p className="mt-2 border-t border-zinc-200 pt-2 text-xs text-zinc-500">
        Ana tema, mekân ve hava sesleri ayrıca, istersen sonra: {usdRange(estimate.audioUsd)}
      </p>
    </div>
  );
}

export function UploadForm() {
  const router = useRouter();
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [estimate, setEstimate] = useState<UploadEstimate | null>(null);
  const [estimating, setEstimating] = useState(false);

  async function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setEstimate(null);
    setError(null);
    if (!file) return;
    setEstimating(true);
    try {
      const { chars, ocrPages } = await readText(file);
      setEstimate(await estimateUpload(chars, ocrPages));
    } catch (err) {
      setError(`Dosya okunamadı: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setEstimating(false);
    }
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) {
      setError("Bir .txt, .rtf, .pdf veya .docx dosyası seç.");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      setStatus("Dosya hazırlanıyor…");
      const input = {
        title: String(form.get("title") ?? ""),
        author: String(form.get("author") ?? ""),
        fileName: file.name,
        size: file.size,
        contentHash: await sha256(file),
      };

      let result = await createBookUpload(input);
      if (!result.ok && "duplicateOf" in result) {
        const proceed = window.confirm(
          `Bu dosya zaten yüklenmiş: "${result.duplicateOf.title}". Yine de yeni bir kopya oluşturulsun mu?`,
        );
        if (!proceed) {
          router.push(`/books/${result.duplicateOf.id}`);
          return;
        }
        result = await createBookUpload({ ...input, force: true });
      }
      if (!result.ok) {
        setError("error" in result ? result.error : "Yükleme başarısız.");
        return;
      }

      setStatus("Dosya yükleniyor…");
      const { error: uploadError } = await createClient()
        .storage.from(BOOKS_BUCKET)
        .uploadToSignedUrl(result.path, result.token, file, { contentType: result.contentType });
      if (uploadError) {
        setError(uploadError.message);
        return;
      }

      setStatus("İşleme başlatılıyor…");
      const res = await fetch(`/api/books/${result.bookId}/process`, { method: "POST" });
      if (!res.ok) {
        setError(`İşleme başlatılamadı: ${(await res.json().catch(() => null))?.error ?? res.status}`);
      }
      router.push(`/books/${result.bookId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      setStatus(null);
    }
  }

  return (
    <form onSubmit={onSubmit} className="card flex max-w-lg flex-col gap-3">
      <label className="text-sm">
        Başlık
        <input className="input mt-1" name="title" required />
      </label>
      <label className="text-sm">
        Yazar
        <input className="input mt-1" name="author" />
      </label>
      <label className="text-sm">
        Dosya (.txt, .rtf, .pdf, .docx)
        <input
          className="input mt-1"
          name="file"
          type="file"
          accept=".txt,.rtf,.pdf,.docx,text/plain,application/rtf,text/rtf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          required
          onChange={onFileChange}
        />
      </label>
      {estimating && <p className="text-xs text-zinc-500">Maliyet hesaplanıyor…</p>}
      {estimate && <EstimateBox estimate={estimate} />}
      {error && <p className="rounded-md bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      {status && <p className="text-sm text-zinc-500">{status}</p>}
      <button className="btn self-start" type="submit" disabled={busy}>
        {busy ? "Yükleniyor…" : "Yükle ve işle"}
      </button>
    </form>
  );
}
