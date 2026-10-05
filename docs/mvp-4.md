# MVP 4 — Kalite, Kişiselleştirme ve Gelişmiş Deneyim

**Amaç:** Üretilen seslerin kalitesini otomatik denetlemek, kullanıcıya kontrol vermek, maliyeti düşürmek ve ürünü yayına hazırlamak.

**Ön koşul:** MVP 3 bitti tanımı sağlanmış olmalı. Bu aşamadaki maddeler birbirinden bağımsızdır; önceliğe göre seçilerek yapılabilir.

---

## 1. Otomatik kalite kontrolü

- [ ] Üretilen her parçayı ses girdisi alabilen bir modele (AI Gateway üzerinden, ör. `google/gemini-3.8-flash`) dinlet:
  ```ts
  const AudioReview = z.object({
    matchesMood: z.boolean(),
    hasVocals: z.boolean(),             // sözsüz olmalı
    hasArtifacts: z.boolean(),          // cızırtı, ani kesilme
    fitsWorld: z.boolean(),             // ortaçağ fantastik evrende synth var mı
    score: z.number().min(0).max(10),
    notes: z.string(),
  });
  ```
- [ ] Skor eşik altındaysa prompt'u notlara göre revize edip en fazla 2 kez yeniden üret
- [ ] Teknik kontroller (`ffmpeg`): sessizlik oranı, clipping, gerçek süre

## 2. Kullanıcı kontrolü

- [ ] Okuyucuda sahne için "🔄 Bu müziği değiştir" / "🔄 Bu ortam sesini değiştir" — kısa bir geri bildirimle ("daha sakin", "yağmur olmasın") yeniden üretim
- [ ] Sahne analizini elle düzeltme (mekân / duygu seçimi) → ilgili sesler otomatik yeniden eşlenir
- [ ] Müzik tarzı tercihi (yükleme sırasında opsiyonel: "orkestral", "minimal piyano", "elektronik ambient")
- [ ] Sadece müzik / sadece ortam / ikisi birden modları

## 3. Canlı mod (deneysel) — Lyria RealTime

- [ ] Gemini API `lyria-realtime-exp` (WebSocket, sözsüz, 48 kHz stereo) ile önceden üretilmiş dosyalar yerine **gerçek zamanlı akan müzik**
- [ ] Sahne değişince ağırlıklı prompt'lar ve `bpm` / `density` / `brightness` yumuşakça güncellenir; müzik kesintisiz dönüşür
- [ ] Not: AI Gateway kapsamı dışında → ayrı `GEMINI_API_KEY` gerekir; deneysel model olduğu için yalnızca opsiyonel bir mod olarak sunulmalı

## 4. Maliyet optimizasyonu

- [ ] **Kitap önbelleği:** aynı `content_hash` başka kullanıcıda işlendiyse analiz + sesleri paylaş (yalnızca kullanıcıya özel olmayan çıktılar; RLS'de paylaşımlı `book_assets` tablosu)
- [ ] **Ortam sesi kütüphanesi:** genel mekânlar (orman/gece/yağmur, şehir caddesi/gündüz) kitaplar arası ortak havuzdan; yalnızca fantastik/özgün mekânlar için yeni üretim
- [ ] Ucuz model ile ön analiz, yalnızca belirsiz sahnelerde pahalı model
- [ ] AI Gateway'de bütçe limiti ve kullanım raporları

## 5. Ürünleşme

- [ ] Kullanım limitleri / abonelik (ör. aylık N kitap) — Stripe
- [ ] Hukuki metinler: kullanım şartları (yüklenen kitap yalnızca kişisel kullanım, paylaşım yok), gizlilik / KVKK (verinin yurt dışı API'lere gönderildiği açıkça belirtilir), üretilen müzik lisans durumu
- [ ] Hesap silme → tüm kitaplar, paragraflar, ses dosyaları silinir (cascade + Storage temizliği)
- [ ] Mobil uyumlu okuyucu, karanlık mod, yazı boyutu ayarı
- [ ] Gözlemlenebilirlik: pipeline adım süreleri, hata oranları, kitap başına maliyet panosu

## 6. İleri fikirler

- [ ] Sesli kitap modu: TTS (AI Gateway TTS modelleri) + arka plan müziği ve ortam sesi birlikte
- [ ] Sahne içi anlık efektler (kapı çarpması, gök gürültüsü) — paragraf seviyesinde işaretleme + tek seferlik SFX
- [ ] Kitabın "soundtrack albümü"nü indirme / paylaşma
