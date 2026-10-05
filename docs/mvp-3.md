# MVP 3 — PDF/DOCX, Dayanıklı Pipeline, İlerleme Ekranı

**Amaç:** Tüm dosya türlerini desteklemek ve uzun süren işlemi yarıda kalsa da devam edebilen dayanıklı bir iş akışına taşımak.

**Ön koşul:** MVP 2 bitti tanımı sağlanmış olmalı.
**Yeni anahtar:** yok.

---

## 1. Duygu paleti — **kaldırıldı**

MVP 3'te temadan türeyen 6–10 parçalık bir duygu paleti (Stable Audio 2.5 audio-to-audio) eklendi. Uygulama duygu/gerilim analizinde boğulduğu ve palet kitap başına ~$0.80–2 tuttuğu için **ambiyans odaklı sadeleştirmede kaldırıldı**.

Yerine:
- Tek ana tema (Lyria), kitap boyunca döner.
- Profil 8–15 **karakterli ana mekân** çıkarır; ses yönetmeni en çok yer kaplayan en fazla 10 tanesine kitaba özel bir yatak yazar.
- Sahneler mekân + hava (yağmur, rüzgâr…) taşır. Okuyucuda üç katman: tema + mekân + hava.

Eski palet kodu, `Cue` / `MusicPalette` şemaları, `palette` / `cues` adımları ve `books.music_palette` kolonu durmuyor (`0006_book_music_ambience_focus.sql`).

## 2. PDF ve DOCX desteği

- [x] `lib/ingest/parse-docx.ts` — `mammoth` `convertToHtml`; `h1–h3` başlıkları bölüm tespitine verilir, dipnotlar atılır. Tarayıcıda da (maliyet tahmini) aynı kütüphane çalışır
- [x] `lib/ingest/parse-pdf.ts` — `unpdf` ile metin çıkarma ve biçimsel temizlik (MVP 1'de yapılmıştı)
- [x] **Taranmış PDF tespiti:** sayfa başına 100 karakterden az metin çıkarsa OCR'a yönlendir
  - OCR: `lib/ingest/ocr-pdf.ts` — PDF 20 sayfalık parçalara bölünür (`pdf-lib`), her parça AI Gateway üzerinden `google/gemini-3.8-flash`'a dosya olarak gider
- [x] Dosya boyutu ve sayfa limiti: 50 MB / 1500 sayfa

## 3. Dayanıklı pipeline — Vercel Workflow

- [x] `workflow` paketi (`withWorkflow`, `next.config.ts`); `workflows/pipeline/index.ts` orkestrasyon, `steps.ts` adımlar:
  ```
  text:  parse → paragraphs → integrity → profile → scenes → locations
  audio: sound_identity → theme → ambience
  ```
- [x] Profil ve sahneler **Flash + thinking low**. Tek geçişte sahne sınırı, mekân, katalog yatağı, hava ve özet.
- [x] Her pipeline adımı süre dilimleriyle çalışır (`runStepSlice`, Vercel'de 240 sn). Dilim dolunca adım kaldığı yerden sürer.
  - `profile` ve `scenes` bitmiş pencereleri Storage'a yazar; `ambience` kaydedilmiş çıktıyı atlar
- [x] Hatalarda otomatik retry yalnızca geçici hatalarda (429 / 5xx / ağ); kalıcı hata `FatalError`
- [x] Route handler'lar `start()` ile workflow başlatır; workflow run id `pipeline_runs.workflow_run_id`'de
- [x] Yerelde kesinti/devam testi için `PIPELINE_SLICE_MS`

## 4. İlerleme ekranı

- [x] `pipeline_steps` / `pipeline_runs` / `books` → **Supabase Realtime** (`components/LiveProgress.tsx`)
- [x] Kullanıcı dostu adım metinleri (`STEP_FRIENDLY`) + sayaçlar
- [x] Tahmini kalan süre (`lib/pipeline/eta.ts`)
- [x] Loglar sayfasında prompt önbelleği isabet oranı (`book_music_cache_by_step_model`)
- [x] İşlem bitince toast (sayfa açıksa)

## 5. Rate limit ve eşzamanlılık

- [x] fal çağrıları için süreç geneli limitler: Lyria 2, ElevenLabs SFX 3
- [x] Kullanıcı başına aynı anda en fazla 1 kitap işleme: diğerleri "Sırada" (`queued`)

## Bitti tanımı

- [x] PDF, DOCX ve TXT kitaplar sorunsuz işleniyor; metin bütünlüğü testi üç formatta da geçiyor (taranmış PDF dahil)
- [x] Okuyucuda tek tema + mekân yatağı + hava katmanı
- [x] Pipeline herhangi bir adımda kesilirse kaldığı yerden devam ediyor
- [x] Kullanıcı işlem ilerlemesini canlı görüyor
