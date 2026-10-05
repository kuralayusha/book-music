# Book Music — Genel Bakış

Kullanıcı kitabını (PDF / DOCX / TXT / RTF) yükler. Sistem kitabı **metne dokunmadan** paragraflara ayırır, LLM ile sahnelere böler ve her sahnenin **mekânını ve havasını** çıkarır. Kitabın ruhuna uygun sözsüz bir **ana tema** (+ duygu varyantları), ana mekânlar için ses yönetmeninin yazdığı **1–3 kısa ortam katmanı** ve yağmur gibi bir **hava katmanı** üretilir. Okuyucu kitabı sahne sahne okurken tema/duygu + mekân katmanları + hava birlikte çalar.

## MVP yol haritası

| Doküman | Kapsam |
|---|---|
| [mvp-1.md](./mvp-1.md) | Auth, TXT yükleme, paragraflama, LLM ile sahne bölme + analiz, sessiz okuyucu |
| [mvp-2.md](./mvp-2.md) | Ana tema, ortam sesleri, iki katmanlı ses + crossfade'li okuyucu |
| [mvp-3.md](./mvp-3.md) | PDF/DOCX/OCR, ilerleme ekranı, dayanıklı pipeline. Duygu paleti eklendi sonra **kaldırıldı** (ambiyans odaklı sadeleştirme) |
| [mvp-4.md](./mvp-4.md) | Kalite kontrol, sahne müziğini yeniden üretme, canlı mod |

Her MVP bir öncekinin üzerine kurulur; bir MVP'nin "Bitti tanımı" sağlanmadan sonrakine geçilmez.

## Teknoloji yığını

- **Framework:** Next.js 16 (App Router), React 19, Tailwind 4, TypeScript
  - Not: Next 16'da `middleware.ts` → **`proxy.ts`** olarak yeniden adlandırıldı. Kod yazmadan önce `node_modules/next/dist/docs/` ilgili sayfası okunmalı.
- **Auth + DB + Storage:** Supabase (Auth, Postgres, Storage, RLS) — `@supabase/ssr`
- **LLM:** Vercel AI SDK (`ai`) + **Vercel AI Gateway** (tek anahtar)
- **Müzik / ses:** ElevenLabs doğrudan API — Music v2.5 (`composition_plan` + `conditioning_ref` + loop glue) ve SFX.
- **Arka plan işleri:** Vercel Workflow (`workflow` paketi, `workflows/pipeline/`). Her pipeline adımı süre dilimleriyle çalışan bir workflow adımıdır; Vercel'de 300 sn sınırına takılan adım kaldığı yerden sürer.
- **Ses oynatma:** Web Audio API — müzik + en fazla üç mekân katmanı + hava

## API anahtar stratejisi

**Tüm LLM çağrıları Vercel AI Gateway üzerinden tek anahtarla** yapılır. Model değiştirmek sadece bir string değiştirmektir.

AI Gateway **müzik üretimini desteklemiyor**. Ses tarafı ElevenLabs doğrudan API kullanır:

| Anahtar | Ne için | Ne zaman gerekli |
|---|---|---|
| `AI_GATEWAY_API_KEY` | Tüm LLM'ler | MVP 1 |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Client / SSR auth | MVP 1 |
| `SUPABASE_SECRET_KEY` | Sunucu tarafı pipeline (RLS bypass) | MVP 1 |
| `ELEVENLABS_API_KEY` | ElevenLabs Music + SFX (Creator önerilir) | MVP 2 |

> ElevenLabs kredi/dakika tabanlıdır (Creator’da müzik ekstra dakika ~$0.16). Ses istemcisi `lib/audio/types.ts` arayüzünün arkasında; `elevenlabs.ts`.

Ses orkestrası (`sound_identity`): ToolLoopAgent şef + uzmanlar (edebi analiz, leitmotif, palette, armoni, composition plan, SFX, critic). Çıktı `MusicIdentity` + `themePlan` / duygu planları — stüdyo brifi, loop ve sessiz intro/outro yasakları.

### AI Gateway ve Vercel Hobby planı

- Gateway token'lara ek ücret (markup) koymaz; sağlayıcının liste fiyatı ödenir.
- Ücretsiz katman: aylık küçük bir kredi, **sadece belirli modeller**, düşük rate limit. Aktifleştirmek için hesaba kart eklemek gerekir.
- Ücretli katman: önceden yüklenen kredi (abonelik değil, 1 yıl geçerli). Hobby hesapta da alınabilir.
- **Hobby kısıtları:** yalnızca ticari olmayan kullanım; function süresi en fazla 300 sn (uzun pipeline Workflow ile adımlara bölünür); aylık 4 CPU-saat, 50K Workflow event.

### Model seçimleri (env ile değiştirilebilir)

| Görev | Varsayılan model | Neden |
|---|---|---|
| Kitap profili, bölüm özetleri, sahne çıkarma | `google/gemini-3.8-flash` | Ucuz, 1M token bağlam, thinking `low` |
| Ses orkestrası şefi + besteci uzmanları | `anthropic/claude-sonnet-5` | Yaratıcı, tutarlı İngilizce plan |
| Edebi analiz / SFX uzmanları | `google/gemini-3.8-flash` | Ucuz, yeterli |
| OCR (taranmış PDF) | `google/gemini-3.8-flash` | PDF dosyasını okuyabiliyor |

## Klasör yapısı

```
app/
  (auth)/login, (auth)/signup
  (panel)/books, (panel)/books/upload, (panel)/books/[id], (panel)/books/[id]/read
  api/books/[id]/process/route.ts, api/books/[id]/audio/route.ts
workflows/pipeline/ index.ts ("use workflow"), steps.ts ("use step")
lib/
  supabase/        client.ts, server.ts, admin.ts
  ai/              models.ts, prompts.ts, schemas.ts, tracked.ts, ambience.ts, music-director/
  ingest/          parse-txt.ts, parse-rtf.ts, parse-pdf.ts, ocr-pdf.ts, parse-docx.ts, paragraphs.ts
  pipeline/        runner.ts, launch.ts, eta.ts, steps/ (parse … sound-identity, theme, theme-loop, emotion-themes, ambience)
  audio/           elevenlabs.ts, encode.ts, prices.ts, tracked.ts, store.ts, types.ts
components/        LiveProgress.tsx, reader/ (AudioProvider.tsx, AudioEngine.ts)
supabase/migrations/
proxy.ts
```

## Değişmez kurallar

1. **Kitap metni asla LLM tarafından yeniden yazılmaz.** Paragraflar koddan ayrılır ve aynen saklanır; LLM yalnızca paragraf ID aralıkları döner.
2. Tüm LLM çıktıları **Zod şeması** ile yapılandırılmış (`generateObject` / `Output.object`) alınır.
3. Müzik/ses prompt'ları **İngilizce** üretilir; kitap Türkçe olabilir.
4. Her kullanıcı yalnızca kendi verisini görür (RLS her tabloda açık).
5. API anahtarları yalnızca sunucuda kullanılır; client'a sadece Supabase publishable key gider.
6. Büyük dosyalar Server Action ile değil, **Supabase Storage signed upload URL** ile doğrudan yüklenir.
7. **Tek leitmotif ailesi.** Sahne başına özel müzik üretilmez; ana tema + beş duygu varyantı (conditioned). Mekân SFX: AI katmanları + paylaşılabilir katalog.

## Tahmini maliyet (orta boy kitap, ~160k karakter / Alice ölçeği)

| Kalem | Tahmin |
|---|---|
| LLM (profil + sahneler, Flash, thinking low) | ~$0.05–0.15 |
| Ses orkestrası (şef + uzmanlar + ≤2 revizyon) | ~$0.15–0.35 |
| Ana tema (ElevenLabs Music, 45 sn, composition plan) | ~$0.12 |
| Loop glue | ~$0.04–0.07 |
| Duygu temaları (5 × 45 sn, theme-conditioned) | ~$0.60 |
| Katalog/hava yatakları (kütüphanede yoksa, 20 sn SFX) | ~$0.04–0.07 / yatak; çoğu kitapta 0–$0.20 |
| **Toplam** | **~$1.00–1.50** |
