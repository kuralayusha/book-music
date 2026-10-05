# MVP 2 — Ana Tema, Arka Plan Sesleri, Sesli Okuyucu

**Amaç:** Her kitaba sözsüz bir ana tema, duygu varyantları, gereken sahnelere döngülü arka plan sesi ve bunları çalan çok kanallı bir okuyucu eklemek.

**Ön koşul:** Kitabın metin işlemi (MVP 1) `ready` durumunda olmalı.
**Anahtar:** `ELEVENLABS_API_KEY` (Creator+ önerilir). Müzik ve SFX yalnız ElevenLabs doğrudan API.

---

## Sağlayıcılar

| İş | ElevenLabs |
|---|---|
| Müzik kimliği | Agentic orkestra (Claude şef + Flash/Claude uzmanlar) → `MusicIdentity` + composition plans |
| Ana tema | Music API `music_v2_5` + `composition_plan` + `store_for_inpainting` · ~$0.12 / 45 sn |
| Loop glue | Aynı API; motif \| glue \| motif · ~$0.05 |
| Duygu temaları (5) | Aynı; `conditioning_ref` ana tema `song_id` · 5 × ~$0.12 |
| Arka plan | ElevenLabs SFX doğrudan · 40 kredi/sn |

- Duygular: joy / sadness / excitement(+/−) / fear — sahne skorları 4 eksen; çalınan varyant 5.
- `lib/audio/elevenlabs.ts`; composition plan + conditioning + loop helpers.
- Tema sessiz intro/outro yasak; loop glue soft-fail (orijinal tema korunur).

## Akış

```
Kitap sayfası "Ses üret" → modal (kapsam) → POST /api/books/[id]/audio
  → runPipeline(kind = "audio")
     sound_identity  Orkestra: themePlan + 5 emotion plan + mekân SFX prompt’ları
     theme           composition_plan → audio_tracks (selected, bed null, meta.elevenlabsSongId)
     theme_loop      glue pass → yeni selected tema (soft-fail)
     emotion_themes  5 varyant conditioned → bed = emo:*
     ambience        eksik katalog/hava/loc SFX
  → Okuyucu: imzalı URL'ler + AudioEngine
```

## 1. Veritabanı — `0003_book_music_audio.sql`

- `book_music_books.music_identity jsonb` (themePlan + emotionThemes[].plan dahil)
- `book_music_audio_tracks.meta.elevenlabsSongId` — inpainting / conditioning için
- Private bucket `book-music-audio` (theme / theme-loop / ambience paths)

## 2. Ses katmanı — `lib/audio/`

| Dosya | Görev |
|---|---|
| `types.ts` | `MusicProvider.generateMusic` + `generateMusicFromPlan`, SFX |
| `elevenlabs.ts` | compose plan, conditioning, loop glue, SFX |
| `prices.ts` | Music ~$0.16/dk; SFX kredi tablosu |
| `tracked.ts` / `generate.ts` / `store.ts` / `estimate.ts` | üretim, depolama, maliyet |

## 3. Arka plan yatakları

- Katalog `lib/ai/ambience.ts`; AI mekân katmanları orkestradan.
- Paylaşılan kütüphane + kitap-özel `magical` / `loc:*`.

## 4. Pipeline

- `PIPELINES.audio = ["sound_identity", "theme", "theme_loop", "emotion_themes", "ambience"]`
- `only=theme,theme_loop` ana temayı yeniler; `only=ambience` eksik yataklar.

## 5. API ve arayüz

- `GET/POST /api/books/[id]/audio` — yalnız `ELEVENLABS_API_KEY`; sağlayıcı seçimi yok.
- Modal kapsam + canlı maliyet (orkestra + tema + loop + duygular + SFX).

## 6. Okuyucu ses motoru

- `AudioEngine`: müzik + ≤3 mekân + hava; crossfade; tema döngüde.
