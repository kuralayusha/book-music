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
- **Müzik / ses:** fal.ai (Lyria 3 Pro tema, ElevenLabs SFX fal üzerinden) **veya** ElevenLabs doğrudan API (Music + SFX). Kitap sayfasındaki modalda karıştırılabilir.
- **Arka plan işleri:** Vercel Workflow (`workflow` paketi, `workflows/pipeline/`). Her pipeline adımı süre dilimleriyle çalışan bir workflow adımıdır; Vercel'de 300 sn sınırına takılan adım kaldığı yerden sürer.
- **Ses oynatma:** Web Audio API — müzik + en fazla üç mekân katmanı + hava

## API anahtar stratejisi

**Tüm LLM çağrıları Vercel AI Gateway üzerinden tek anahtarla** yapılır. Model değiştirmek sadece bir string değiştirmektir.

AI Gateway **müzik üretimini desteklemiyor**. Ses tarafı fal.ai kullanır:

| Anahtar | Ne için | Ne zaman gerekli |
|---|---|---|
| `AI_GATEWAY_API_KEY` | Tüm LLM'ler | MVP 1 |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Client / SSR auth | MVP 1 |
| `SUPABASE_SECRET_KEY` | Sunucu tarafı pipeline (RLS bypass) | MVP 1 |
| `FAL_KEY` | Lyria 3 Pro (tema) ve/veya ElevenLabs SFX fal üzerinden | MVP 2 (fal seçilince) |
| `ELEVENLABS_API_KEY` | ElevenLabs Music + SFX doğrudan | MVP 2 (ElevenLabs seçilince; Creator önerilir) |

> fal.ai abonelik istemiyor; önceden yüklenen krediden harcıyor. ElevenLabs doğrudan API kredi/dakika tabanlıdır (Creator’da müzik ekstra dakika ~$0.16). Ses istemcisi `lib/audio/types.ts` arayüzünün arkasında; `fal.ts` ve `elevenlabs.ts`.

Ses yönetmeni (`sound_identity`) tema prompt’unu stüdyo brifi olarak yazar: tür, duygu, enstrüman, BPM, ton, kısa arrangement, `Instrumental only` ve loop yasakları — edebi metafor değil.

### AI Gateway ve Vercel Hobby planı

- Gateway token'lara ek ücret (markup) koymaz; sağlayıcının liste fiyatı ödenir.
- Ücretsiz katman: aylık küçük bir kredi, **sadece belirli modeller**, düşük rate limit. Aktifleştirmek için hesaba kart eklemek gerekir.
- Ücretli katman: önceden yüklenen kredi (abonelik değil, 1 yıl geçerli). Hobby hesapta da alınabilir.
- **Hobby kısıtları:** yalnızca ticari olmayan kullanım; function süresi en fazla 300 sn (uzun pipeline Workflow ile adımlara bölünür); aylık 4 CPU-saat, 50K Workflow event.

### Model seçimleri (env ile değiştirilebilir)

| Görev | Varsayılan model | Neden |
|---|---|---|
| Kitap profili, bölüm özetleri, sahne çıkarma | `google/gemini-3.8-flash` | Ucuz, 1M token bağlam, thinking `low` |
| Ses yönetmeni (tema + mekân katalog katmanları) | `anthropic/claude-sonnet-5` | Yaratıcı, tutarlı İngilizce tarif |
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
  ai/              models.ts, prompts.ts, schemas.ts, tracked.ts, ambience.ts
  ingest/          parse-txt.ts, parse-rtf.ts, parse-pdf.ts, ocr-pdf.ts, parse-docx.ts, paragraphs.ts
  pipeline/        runner.ts, launch.ts, eta.ts, steps/ (parse … locations, sound-identity, theme, ambience)
  audio/           fal.ts, elevenlabs.ts, encode.ts, prices.ts, tracked.ts, store.ts, types.ts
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
7. **Tek leitmotif ailesi.** Sahne başına özel müzik üretilmez; ana tema + dört duygu varyantı. Mekân için özel SFX üretilmez — paylaşılabilir katalog katmanları seçilir.

## Tahmini maliyet (orta boy kitap, ~160k karakter / Alice ölçeği)

| Kalem | Tahmin |
|---|---|
| LLM (profil + sahneler, Flash, thinking low) | ~$0.05–0.15 |
| Ses kimliği (Claude, tek çağrı) | ~$0.03 |
| Ana tema (Lyria / ElevenLabs, 45 sn) | $0.08 / ~$0.12 |
| Duygu temaları (5 varyant: +/− heyecan, ayrı sağlayıcı seçilebilir) | ~$0.40–0.60 |
| Katalog/hava yatakları (kütüphanede yoksa, 20 sn SFX) | $0.04–0.07 / yatak; çoğu kitapta 0–$0.20 |
| **Toplam** | **~$0.25–0.90** (sağlayıcı seçimine göre) |
