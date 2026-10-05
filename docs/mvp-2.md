# MVP 2 — Ana Tema, Arka Plan Sesleri, Sesli Okuyucu

**Amaç:** Her kitaba sözsüz bir ana tema, gereken sahnelere döngülü arka plan sesi ve bunları çalan iki kanallı bir okuyucu eklemek.

**Ön koşul:** Kitabın metin işlemi (MVP 1) `ready` durumunda olmalı.
**Yeni anahtarlar:** `FAL_KEY` (fal.ai) ve isteğe bağlı `ELEVENLABS_API_KEY` (ElevenLabs doğrudan). Kitap sayfasındaki modalda tema ve arka plan için sağlayıcı ayrı seçilir.

---

## Sağlayıcılar

| İş | `fal` | `elevenlabs` |
|---|---|---|
| Müzik kimliği | Claude (AI Gateway) — her zaman | aynı |
| Ana tema (sakin) | `fal-ai/lyria3/pro` · $0.08 | Music API `music_v2_5` · ~$0.12 / 45 sn |
| Duygu temaları (4) | aynı, ayrı seçilebilir | aynı, ayrı seçilebilir · 4 × ~$0.12 |
| Arka plan | ElevenLabs SFX **fal üzerinden** · $0.04 / 20 sn | ElevenLabs SFX **doğrudan** · 40 kredi/sn |

- Ana tema, duygu temaları ve arka plan sağlayıcıları karıştırılabilir.
- Duygular: joy / sadness / excitement(+/−) / fear — sahne skorları 4 eksen (excitement = enerji); çalınan varyant 5 (heyecan joy≥fear → bright, değilse dark).
- `lib/audio/fal.ts` ve `lib/audio/elevenlabs.ts`; seçim `RunOptions.providers` ile workflow’a gider.
- Tema prompt’u stüdyo brifi; duygu varyantları aynı leitmotif ailesinden.
- **Kitap başı tahmin:** sağlayıcıya göre değişir; modal canlı gösterir.

## Akış

```
Kitap sayfası "Ses üret" → modal (kapsam + tema/sfx sağlayıcı) → POST /api/books/[id]/audio
  → runPipeline(kind = "audio", providers)
     sound_identity  Claude: ana tema + 4 duygu varyantı + mekân başına 1–3 katalog katmanı
     theme           sakin ana tema → audio_tracks (selected = true, bed null)
     emotion_themes  5 duygu varyantı → audio_tracks (bed = emo:joy|sadness|excitement_bright|excitement_dark|fear)
     ambience        yalnızca eksik katalog/hava (ve magical); loc:* üretilmez
  → Okuyucu: 1 saatlik imzalı URL'ler + AudioEngine (müzik + ≤3 mekân + hava)
```

## 1. Veritabanı — `0003_book_music_audio.sql`

- `book_music_books.music_identity jsonb`
- `book_music_pipeline_runs.kind` (`text` | `audio`)
- `book_music_ai_calls`: `operation` += `generateMusic`, `generateSfx`; `cost_source` += `price_table`. Ses maliyetleri böylece mevcut maliyet görünümlerine ve `/logs` sayfasına kendiliğinden düşüyor.
- `book_music_audio_tracks`: `scope` (`book` | `global`), `kind` (`theme` | `ambience`), `bed`, `prompt`, `negative_prompt`, `provider`, `model`, `request_id`, `storage_path`, `mime_type`, `bytes`, `cost_usd`, `status`, `selected`, `error`, `meta`.
  - Global kayıtta `book_id` boş; üreten kitap `meta.sourceBookId` alanında.
  - RLS: kullanıcı kendi kayıtlarını ya da `scope = 'global'` olanları okuyabilir. Yazma yalnızca servis anahtarıyla.
- Private bucket `book-music-audio`:
  - `books/{user}/{book}/theme-{id}.mp3`
  - `books/{user}/{book}/ambience-magical-{id}.mp3`
  - `library/ambience/{bed}-{id}.mp3`

## 2. Ses katmanı — `lib/audio/`

| Dosya | Görev |
|---|---|
| `types.ts` | `MusicProvider.generateMusic({prompt, negativePrompt})`, `SfxProvider.generateSfx({prompt, durationSec, loop})` |
| `fal.ts` / `elevenlabs.ts` | fal veya doğrudan ElevenLabs sağlayıcıları |
| `prices.ts` | Model başına liste fiyatı (parça / saniye; Creator varsayımları) |
| `tracked.ts` | `trackedGenerateAudio`: deneme başına `ai_calls` satırı, `cost_source = 'price_table'`, hata → tekrar + olay logu |
| `generate.ts` | `audio_tracks` satırı aç → üret → Storage'a yükle → `ready` / `failed` |
| `store.ts` | Kullanılan yataklar, hazır parçalar, seçili tema, imzalı URL'ler |
| `estimate.ts` | Tahmini maliyet (yönetmen + tema + yeni yatak); `music`/`sfx` backend’e göre |

## 3. Arka plan yatakları

- Katalog `lib/ai/ambience.ts`. Her yatağın sabit İngilizce SFX prompt'u (`AMBIENCE_SFX`) var; hepsine "seamless loop, steady and even, no sudden or one-off sounds, no music, no speech" eklenir.
- Çalacak yatak `effectiveBed()` ile seçilir: güven < 0.7 ise `none`. `none` sahnelerde yalnızca müzik çalar.
- **Paylaşılan kütüphane:** `magical` dışındaki yataklar bir kez üretilir, tüm kitaplarda tekrar kullanılır. `magical` her kitap için müzik kimliğindeki `magicalAmbiencePrompt` ile ayrıca üretilir.
- Sahne–parça bağlantısı DB'de tutulmaz; okuma anında kitap teması + `effectiveBed` ile eşleşir. Eşik değişse ya da metin yeniden işlense bile yeniden bağlama gerekmez.

## 4. Pipeline

- `PIPELINES = { text: [...7 adım], audio: ["music_identity", "theme", "ambience"] }`.
- `createRun(bookId, userId, kind)`, `runPipeline(ctx, { kind, reset, only })`.
- `hasActiveRun` iki tür için ortak: aynı kitapta metin ve ses işlemi aynı anda çalışmaz.
- Ses çalıştırması `books.status` alanına dokunmaz.
- Tam çalıştırma: önceki ses işlemi başarısızsa kaldığı yerden devam eder, değilse baştan üretir. `?only=theme` "Temayı yeniden üret", `?only=ambience` "Eksik arka plan seslerini üret".

## 5. API ve arayüz

- `GET /api/books/[id]/audio?only=…&music=…&sfx=…` → tahmin; `POST` body `{ only, music, sfx }` → işlemi başlatır.
- Kitap sayfası "Ses" bölümü: tek **Ses üret / Sesleri yönet** düğmesi → modal (kapsam, tema sağlayıcısı, arka plan sağlayıcısı, canlı maliyet). Adımlar, müzik kimliği, tema ve yatak oynatıcıları aynı.
- Kütüphane kartında "♪ Müzikli" etiketi.
- Kalite raporunda "Tema yok" ve "Eksik arka plan sesi" kontrolleri.

## 6. Okuyucu ses motoru

- `read/layout.tsx` → `AudioProvider`. Layout sahne geçişlerinde yeniden oluşmadığı için ses kesilmez.
- `read/page.tsx` → `<SceneAudio theme bed nextBed>`; URL'ler sahiplik kontrolünden sonra servis anahtarıyla imzalanır (1 saat). Motor parçaları URL'ye göre değil parça kimliğine göre önbelleğe alır.
- `components/reader/AudioEngine.ts` (Web Audio):
  - İki kanal (müzik, arka plan), her değişimde giden/gelen ses çifti, 2 sn crossfade.
  - Tema döngüde; sahne değişince yeniden başlamaz. Aynı yatak devam ederse dokunulmaz; `none` olunca 2 sn'de susar.
  - ffmpeg'siz normalizasyon: çözülen sesin RMS'i ölçülür, müzik ~-22 dBFS, arka plan 8 dB altı (en fazla +12 dB kazanç).
  - Otomatik oynatma kuralı: "♪ Sesi aç" butonu. Tercih `localStorage`'da; daha önce açıldıysa ilk tıklama/tuşta kendiliğinden başlar.
  - Kontroller: müzik ve arka plan için ayrı seviye, sessiz, kapat.
  - Sonraki sahnenin yatağı önceden indirilip çözülür.

## Bitti tanımı

- Hazır her kitap için butonla tema üretilebiliyor; maliyet önceden gösteriliyor ve sonradan DB'de görünüyor.
- Arka plan sesi yalnızca eşiği geçen sahnelerde çalıyor; paylaşılan yataklar ikinci kez üretilmiyor.
- Okuyucuda müzik sahne değişince kesilmiyor; arka plan sesi yumuşakça değişiyor ve okumayı bastırmıyor.
