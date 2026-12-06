# MusicPlus

> **English documentation:** [README.md](README.md)

**MusicPlus**, kendi sunucunuzda barındırabileceğiniz (self-hosted), açık kaynaklı bir Spotify dinleme geçmişi, kişisel müzik istatistikleri, keşif ve oynatma uygulamasıdır. Tek kullanıcıyla veya birden fazla kullanıcıyla çalışacak şekilde tasarlanmıştır.

**Sürüm:** `v1.0.0` · **Lisans:** `AGPL-3.0-only` · **Depo:** [github.com/BatuhanGns/MusicPlus](https://github.com/BatuhanGns/MusicPlus)

## MusicPlus Nedir?

Spotify, yalnızca son 50 dinlenen parçayı API üzerinden sunar. MusicPlus; dinleme geçmişinizi ve beğendiğiniz şarkıları düzenler, isteğe bağlı olarak Google Sheets’e senkronize eder, tarayıcı tarafında IndexedDB önbelleğiyle hızlı ve çevrimdışı çalışabilen bir arayüz sunar, akıllı keşif listeleri oluşturur ve Spotify Connect / Web Playback SDK üzerinden oynatma kontrolü sağlar.

## Temel Özellikler

- **Spotify OAuth & Çoklu/Tekli Kullanıcı Desteği**: Dinamik kullanıcı yapısı; tek kişiyle kurulabileceği gibi istenirse birden fazla kullanıcıyla da çalışır (`MAX_USERS` isteğe bağlıdır).
- **Dinleme Geçmişi & Incremental Sync**: Spotify’dan son dinlemeleri ve beğenilen şarkıları (`GET /me/tracks`) çeker, Google Sheets’te kullanıcıya özel `User{id}_Detailed` ve `User{id}_Summary` sekmelerinde saklar; tarayıcıdaki IndexedDB önbelleğine yalnızca yeni satırlar aktarılır.
- **Yerel Mod (Local-First Mode)**: Google Sheets yapılandırılmadığında uygulama otomatik olarak yerel modda çalışır; veriler tarayıcıdaki IndexedDB üzerinde tutulur.
- **İstatistikler & Analiz**: Günlük, haftalık, aylık, yıllık ve tüm zamanlar görünümü; saatlik dağılım, süre analizi, son 72 saat akışı ve Top 20 şarkılar/sanatçılar.
- **Gelişmiş Keşif Listeleri**: Dinleme davranışları, beğenilen şarkılar, dönemsel eğilimler ve öneri geçmişi sinyalleriyle üretilen kişisel koleksiyonlar (*Sana Özel*, *Yeniden Keşfet*, *Yeni Keşifler*, *Beğendiklerine Benzer*, *Favori Sanatçılarından*, *Uzun Zamandır Dinlemediklerin*, *Son Zamanlarda Dinlediklerin*) ve tek tıkla Spotify’a **Favori Şarkılar** olarak kaydetme.
- **Oynatıcı (Mini Player + Tam Ekran Player)**: Spotify Connect cihaz yönetimi, Web Playback SDK (Spotify Premium gerektirir), karıştır/tekrar ve Media Session entegrasyonu.
- **Senkronize Şarkı Sözleri**: LRCLIB üzerinden zaman damgalı (`.lrc`) şarkı sözü eşleştirme ve tam ekran söz görünümü.
- **Playlist Yönetimi**: Mevcut Spotify çalma listelerini görüntüleme, düzenleme (ada/sanatçıya/dinlenmeye göre sıralama, karıştırma, toplu beğenme/takip) ve dinleme geçmişinden yeni liste oluşturma.
- **Çoklu Dil Desteği (i18n) & Özel Dil İçe Aktarma**: Varsayılan İngilizce dahil yerleşik diller (`en`, `tr`, `de`, `es`, `fr`) ve kullanıcının kendi cihazına özel `.json` dil dosyası içe/dışa aktarma desteği.
- **Haftalık Leaderboard (Çoklu Kullanıcıda)**: Birden fazla kullanıcı bağlıysa haftalık toplam dinleme süresi ve adedini karşılaştırır; şarkı veya sanatçı ayrıntısı paylaşılmaz.
- **Geçmiş İçe Aktarma & JSON Yedekleme**: Spotify *Extended streaming history* / *Account data* (`.zip` / `.json`) içe aktarma ve kullanıcıya özel `musicplus.backup` dışa/içe aktarma.
- **PWA & Web Push Bildirimleri**: Yüklenebilir PWA desteği ve Ayarlar sayfasında isteğe bağlı **Abonelik yenileme hatırlatıcısı** (varsayılan olarak kapalıdır; etkinleştirildiğinde seçilen tarihten 1 gün önce bildirim gönderir).

## Ekran Görüntüleri

Bu depoda henüz kişisel veri içermeyen örnek ekran görüntüsü bulunmamaktadır. Kurulum sonrasında kendi örneğinizden hassas/kişisel bilgileri gizleyerek ekran görüntüleri ekleyebilirsiniz.

## Teknolojiler

- **Backend**: Node.js (`>=18`), Express, `cookie-session`, `googleapis`, `web-push`, `dotenv`
- **Frontend**: Vanilla HTML/CSS/JavaScript (tek sayfa uygulaması), IndexedDB, Service Worker (PWA), JSZip (CDN)
- **Veritabanı**: Google Sheets API v4 (isteğe bağlı; yoksa IndexedDB Local Mode)
- **Harici API’ler**: Spotify Web API & Web Playback SDK, LRCLIB

## Gereksinimler

- Node.js `18` veya üzeri
- Bir Spotify Developer uygulaması (`Client ID` ve `Client Secret`)
- *(İsteğe bağlı — Full Mode için)* Google Cloud projesi, etkinleştirilmiş Google Sheets API, Service Account (JSON anahtarı) ve boş bir Google E-Tablosu (`SHEET_ID`). Bu bilgiler girilmezse uygulama otomatik olarak **Yerel Mod (Local-First Mode)** ile açılır.
- Web Playback SDK ve uzaktan oynatma kontrolü için **Spotify Premium** hesabı (isteğe bağlı; istatistik/arşiv özellikleri ücretsiz hesaplarla da çalışır).

## Kurulum ve Yapılandırma

1. **Spotify Developer Uygulaması**:
   - [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) üzerinden uygulama oluşturun.
   - **Redirect URIs** içine `http://localhost:3000/callback` (yerel) veya `https://alan-adiniz.com/callback` (canlı) ekleyin.
   - **Web API** ve **Web Playback SDK** seçeneklerini işaretleyin.
2. **Google Sheets API (İsteğe Bağlı)**:
   - Google Cloud Console’da Google Sheets API’yi etkinleştirin, bir Service Account oluşturup JSON anahtarını alın ve hedef E-Tabloyu servis hesabı e-postasıyla **Düzenleyen** olarak paylaşın.
3. **Ortam Değişkenleri**:
   - `.env.example` dosyasını `.env` olarak kopyalayın ve bilgilerinizi girin (`SESSION_SECRET`, `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` ve isteğe bağlı Sheets değişkenleri).
4. **Başlatma**:

```bash
git clone https://github.com/BatuhanGns/MusicPlus.git
cd MusicPlus
npm install
npm start
```

Tarayıcıda `http://localhost:3000` adresini açın.

## Çoklu Dil ve Özel Dil Dosyası

- Yerleşik dil dosyaları `locales/` klasöründe tutulur (`en.json`, `tr.json`, `de.json`, `es.json`, `fr.json`).
- **Ayarlar → Dil** bölümünden anında dil değiştirebilir, kendi `.json` dil dosyanızı yalnızca bu cihaza içe aktarabilir veya mevcut sözlüğü JSON olarak dışa aktarabilirsiniz.
- Depoya yeni dil katkısı yapmak için [CONTRIBUTING.md](CONTRIBUTING.md) dosyasındaki dil katkısı rehberini inceleyin.

## Lisans ve Sürüm

Bu proje **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)** ile lisanslanmıştır. Ayrıntılar için [LICENSE](LICENSE) dosyasına bakın.

Sürüm numarası merkezi olarak `package.json` içindeki `version` alanından (`v1.0.0`) yönetilir.
