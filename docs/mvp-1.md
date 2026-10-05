# MVP 1 — Hesap, TXT Yükleme, Sahne Analizi, Sessiz Okuyucu

**Amaç:** Kitabın doğru sahnelere bölündüğünü ve her sahnenin ortam/duygu analizinin anlamlı olduğunu **ses üretmeden** kanıtlamak. Projenin en riskli yapay zekâ kısmı burası; prompt'lar burada olgunlaşır.

**Durum:** Kod tamamlandı. Uçtan uca test için `AI_GATEWAY_API_KEY` ve `SUPABASE_SECRET_KEY` gerekli.

---

## Kurulum

1. `.env.local` içine:
   - `AI_GATEWAY_API_KEY` — Vercel > AI Gateway > API Keys
   - `SUPABASE_SECRET_KEY` — Supabase (herseydenbiraz) > Project Settings > API Keys > `service_role` (legacy) veya yeni secret key
   - Supabase URL ve publishable (anon) key zaten dolu.
2. AI Gateway'e kredi yükle ve bütçe limiti koy (seçilen modeller ücretsiz katmanda olmayabilir).
3. `npm run dev` → `/signup` ile hesap aç → `/books/upload` ile `.txt` yükle.

Supabase projesi paylaşımlı (`herseydenbiraz`). Tüm nesneler `book_music_` önekli; `auth.users` diğer uygulamalarla ortak, e-posta onayı gibi Auth ayarları proje geneli.

## Akış

```
Upload (signed URL → Storage) → POST /api/books/[id]/process → after(runPipeline)
  parse → paragraphs → integrity → profile → segment → analyze → locations → ready
```

- Runner: [lib/pipeline/runner.ts](../lib/pipeline/runner.ts). Önceki çalıştırmalarda tamamlanmış adımlar atlanır; bir adım çalıştırılınca sonraki adımların hepsi yeniden çalışır.
- **Devam et:** kaldığı adımdan sürdürür. `analyze` sahne bazında devam eder (yalnızca analizi olmayan sahneler).
- **Baştan işle:** `?reset=1` — paragraf, sahne, mekân ve profil silinir.
- Vercel'de 270 sn zaman bütçesi var (Hobby limiti 300 sn); aşılırsa adım durur ve "Devam et" ile sürer. Lokalde sınır yok. Kalıcı çözüm MVP 3'te Vercel Workflow.

## Adımlar

| Adım | Dosya | Model | Ne yapar |
|---|---|---|---|
| parse | `steps/parse.ts` | — | Storage'dan indirir, UTF-8 / Windows-1254 çözer, satır sonlarını normalize eder |
| paragraphs | `steps/paragraphs.ts` | — | Boş satırlardan böler, başlık/bölüm tespiti, >1500 karakterlik paragrafları cümle sınırından böler |
| integrity | `steps/integrity.ts` | — | `text + separator` birleşimi kaynak metinle SHA-256 olarak birebir aynı olmalı; değilse durur |
| profile | `steps/profile.ts` | `MODEL_LONG_CONTEXT` | Book bible. ~700k token üzeri kitaplarda önce parça özetleri (`MODEL_SCENE`) |
| segment | `steps/segment.ts` | `MODEL_LONG_CONTEXT` | ~140k karakterlik pencereler; LLM sahne başlangıç paragraf ID'lerini ve değişim türünü (`chapter/location/time/pov/mood`) döner. Sınır = müziğin değişmesi gereken yer; aynı mekânda da belirgin duygu dönüşlerinde bölünür. Kod sınırları düzeltir, kısa sahneleri (<2 paragraf veya <150 kelime) birleştirir |
| analyze | `steps/analyze.ts` | `MODEL_SCENE` | 5 paralel; profil + bilinen mekânlar + önceki sahnenin son 2 paragrafı + sahne metni → `SceneAnalysis` (mekân, zaman, hava, duygu, gerilim, arka plan ortamı) |

**Arka plan ortamı:** [lib/ai/ambience.ts](../lib/ai/ambience.ts) — sabit katalogdan sahne başına **en fazla bir** sürekli, döngüde rahatsız etmeyen ses (`subway`, `crowd_murmur`, `rain_light`…). Varsayılan `none`; tek seferlik sesler (kapı, ayak sesi, saat) bilinçli olarak yok. Model bir `confidence` verir, `AMBIENCE_MIN_CONFIDENCE` (0.7) altı `none` sayılır — eşik yeniden işlemeden değiştirilebilir. Katalog MVP 2'de kitap başına tekrar kullanılabilir ses dosyalarına karşılık gelir.

**Düşünme (reasoning) ayarı:** [lib/ai/models.ts](../lib/ai/models.ts) `thinking` — gizli düşünme token'ları çıktı fiyatından faturalanıyor. Gemini yalnızca kendi `thinkingConfig.thinkingLevel` ayarını dinliyor (AI SDK'nın genel `reasoning` ayarı Gateway üzerinden etkisiz). Profil, analiz ve mekân birleştirme `low`; sahne bölme kalite için varsayılan seviyede.

## Kalite ölçümü

- **Kalite raporu** ([lib/quality.ts](../lib/quality.ts)) — kitap sayfasında ve okuyucu panelinde, ücretsiz otomatik kontroller: çok büyük sahne, çok parçalı bölme, düz gerilim eğrisi, duygu çeşitliliği, belirsiz zaman, profilde olup sahnelerde olmayan mekân, arka plan değişim sıklığı, eski analiz formatı.
- **Altın set** (`eval/gold/*.json`) — elle işaretlenmiş sahne sınırları (alternatif ve isteğe bağlı sınırlarla), paragraf aralığı başına kabul edilen duygular, gerilim aralığı, mekân anahtar kelimeleri ve arka plan sesleri. `npm run eval` en son işlenmiş sürümü puanlar (sınır F1 ±1 paragraf toleransla; duygu/gerilim/mekân/arka plan paragraf ağırlıklı uyum), sonucu `eval/results/`'a yazar ve önceki ölçümle farkı gösterir. Prompt veya model değişikliğinden sonra: ilgili kitabı "Baştan işle" → `npm run eval`.

| Paperweight Library | Sınır F1 | Gerilim | Mekân | Sahne | Maliyet |
|---|---|---|---|---|---|
| İlk prompt'lar | %67 | %84 | %79 | 3 | $0.146 |
| Müzik odaklı bölme + düşük düşünme | %100 | %96 | %100 | 6 | $0.122 (analiz sahne başına $0.017 → $0.0027) |
| locations | `steps/locations.ts` | `MODEL_EMBEDDING` + `MODEL_SCENE` | Benzerlik ≥0.85 otomatik birleşir, 0.75–0.85 arası çiftler tek LLM çağrısıyla onaylanır |

Şemalar: [lib/ai/schemas.ts](../lib/ai/schemas.ts). Prompt'lar: [lib/ai/prompts.ts](../lib/ai/prompts.ts).

**Metin kuralı:** Kitap metni LLM'e sadece okutulur. Paragraflar kod ile ayrılır, her paragrafın ardından gelen boşluk `separator` sütununda saklanır; böylece metin birebir yeniden kurulabilir. Okuyucudaki satır birleştirme yalnızca görüntülemedir.

## Veritabanı

Migration: [supabase/migrations/0001_book_music_init.sql](../supabase/migrations/0001_book_music_init.sql)

| Tablo | İçerik |
|---|---|
| `book_music_books` | Kitap, durum, `current_step`, `profile` (jsonb) |
| `book_music_paragraphs` | `idx`, orijinal `text`, `separator`, `chapter_idx`, `is_heading` |
| `book_music_scenes` | Paragraf aralığı, `analysis` (jsonb), `location_id` |
| `book_music_locations` | Tekil mekânlar, `aliases`, `embedding vector(768)` |
| `book_music_reading_progress` | Kullanıcının kaldığı sahne |
| `book_music_pipeline_runs` | Her işleme tetiklemesi |
| `book_music_pipeline_steps` | Çalıştırma başına adım durumu, ilerleme, hata |
| `book_music_ai_calls` | **Her AI çağrısı**: model, sağlayıcı, generation ID, deneme no, token'lar (girdi/çıktı/reasoning/cache), `cost_usd`, `cost_source`, ilk token gecikmesi, süre, hata, meta |
| `book_music_events` | Olay logu (info/warn/error + jsonb veri) |

Maliyet görünümleri (`security_invoker`, RLS uygulanır): `book_music_cost_by_book`, `book_music_cost_by_book_step`, `book_music_cost_by_step`, `book_music_cost_by_model`, `book_music_cost_daily`.

RLS: kullanıcı yalnızca kendi satırlarını okur; pipeline yazmaları secret key ile yapılır. Storage bucket `book-music-books` (private), yol `{user_id}/{book_id}/source.{txt|rtf|pdf}`.

## Maliyet takibi

[lib/ai/tracked.ts](../lib/ai/tracked.ts) — tüm çağrılar `trackedGenerateObject` / `trackedEmbedMany` üzerinden geçer:

1. Çağrıdan önce `running` satırı açılır.
2. Bitince token'lar, süre ve `providerMetadata.gateway.generationId` yazılır.
3. Arka planda `gateway.getGenerationInfo()` ile **gerçek maliyet** alınır (`cost_source = 'gateway'`). Kayıt gecikmeli oluştuğu için 404'te tekrar denenir.
4. Generation ID yoksa model fiyatı × token ile tahmin edilir (`estimated`).
5. Her hata ve yeniden deneme ayrı satırdır (`attempt`).

`/logs` sayfasındaki "Maliyetleri yenile" butonu maliyeti eksik kalan çağrıları tekrar sorgular.

## Arayüz

- `/login`, `/signup`
- `/books` — kütüphane (kartlar, okuma ilerlemesi, kitap başına maliyet)
- `/books/upload` — başlık, yazar, `.txt` veya `.rtf` (RTF `lib/ingest/parse-rtf.ts` ile düz metne çevrilir, biçimlendirme/başlık-altbilgi/resimler atılır, Türkçe kod sayfaları `\ansicpg` + `\fcharset` ile çözülür) veya `.pdf` (`lib/ingest/parse-pdf.ts`, `unpdf` ile metin öğelerini çıkarır; paragrafları satır aralığı, girinti, kısa son satır ve font boyutundan yeniden kurar, sayfa numaralarını ve tekrar eden üst/alt bilgileri atar, satır sonu tirelerini birleştirir; taranmış PDF'leri net bir hatayla reddeder); seçilen dosya için işleme öncesi tahmini maliyet aralığı gösterilir; aynı dosya (SHA-256) tekrar yüklenirse uyarır
- `/books/[id]` — adım durumu (işlerken 3 sn'de bir yenilenir), Devam et / Baştan işle, maliyet özeti (adım kırılımlı), kitap profili, sahne tablosu, son AI çağrıları, olay logu
- `/books/[id]/read?scene=N` — sahne sahne okuyucu (← → tuşları, sahne seçici), üstte mekân · zaman · hava · duygu · arka plan; yanda bilgi paneli (bölünme sayıları, tıklanabilir gerilim eğrisi, duygu/zaman/ortam dağılımı, mekânlar, profil, kalite uyarıları); okuma konumu kaydedilir
- `/logs` — toplam harcama, AI Gateway bakiyesi, kitap/adım/model/gün kırılımları, filtrelenebilir AI çağrıları (detaylı), olay logu

## Bitti tanımı

- [x] Kayıt / giriş, kullanıcı yalnızca kendi kitaplarını görüyor (RLS)
- [x] TXT yüklenince kitap otomatik işleniyor
- [x] Metin bütünlüğü kontrolü (Alice in Wonderland ve sentetik Türkçe metinle doğrulandı)
- [x] Her AI çağrısının token, süre ve maliyeti DB'de; toplam ve kırılımlar panelde
- [x] Gerçek bir hikâyeyle uçtan uca test (The Paperweight Library, RTF)
- [x] PDF ile uçtan uca test (Alice ilk 2 bölüm, A5 iki yana yaslı: 84/84 paragraf, 7 sahne, $0.12)
- [x] Kalite raporu + altın set ölçümü, ilk prompt ayarı
- [ ] Altın sete 2–4 hikâye daha (farklı tür: aksiyon, Türkçe, fantastik; dış mekân ve kalabalık sahneler)
- [ ] Uzun bir romanla maliyet/süre ölçümü
