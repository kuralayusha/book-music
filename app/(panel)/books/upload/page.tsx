import { MAX_PDF_PAGES } from "@/lib/ingest/parse-pdf";
import { UploadForm } from "./UploadForm";

export default function UploadPage() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">Kitap yükle</h1>
      <p className="text-sm text-zinc-500">
        .txt, .rtf, .pdf ve .docx dosyaları (en fazla 50 MB, PDF&apos;de {MAX_PDF_PAGES} sayfa). Biçimlendirme atılır,
        yalnızca metin alınır; PDF&apos;de sayfa numaraları ve üst/alt bilgiler de atılır, DOCX başlık stilleri bölüm
        başlığı olur. Taranmış (yalnızca görüntü olan) PDF&apos;ler OCR ile okunur; bu ek maliyet tahminde görünür.
        Metin hiçbir şekilde değiştirilmeden paragraflara ayrılır,
        ardından yapay zekâ kitabı sahnelere böler ve her sahnenin mekânını ve havasını çıkarır. Ses istersen sonra üretilir: bir ana tema, sık geçen mekânların kendi sesi ve yağmur gibi hava katmanı.
      </p>
      <UploadForm />
    </div>
  );
}
