/* MusicPlus Aile Sürümü — Başarımlar (Achievements) Motoru
 * UMD modülü: Hem Node.js (server.js) hem Tarayıcı (public/index.html) tarafından kullanılır.
 */
(function (root, factory) {
 if (typeof module === 'object' && module.exports) {
  module.exports = factory();
 } else {
  root.MusicPlusAchievements = factory();
 }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
 'use strict';

 const CATEGORIES = [
  { id: 'minutes', title: 'Toplam Dinleme Süresi', motif: 'dial' },
  { id: 'artists', title: 'Farklı Sanatçılar', motif: 'star' },
  { id: 'tracks', title: 'Farklı Şarkılar', motif: 'vinyl' },
  { id: 'artist_focus', title: 'Sanatçı Başarımları', motif: 'crown' },
  { id: 'track_focus', title: 'Şarkı Başarımları', motif: 'note' },
  { id: 'records', title: 'Günlük ve Haftalık Rekorlar', motif: 'bolt' },
  { id: 'secret', title: 'Gizli Başarımlar', motif: 'secret', isSecret: true }
 ];

 const ACHIEVEMENTS = [
  // Kategori A — Toplam Dinleme Süresi
  { id: 'min_1000', cat: 'minutes', subcat: 'A', tier: 1, target: 1000, label: '1.000', unit: 'dakika', title: 'İlk 1.000 Dakika', desc: 'Toplam 1.000 dakika müzik dinle.', notifyText: '1.000 dakika müzik dinledin.' },
  { id: 'min_3000', cat: 'minutes', subcat: 'A', tier: 1, target: 3000, label: '3.000', unit: 'dakika', title: '3.000 Dakika', desc: 'Toplam 3.000 dakika müzik dinle.', notifyText: '3.000 dakika müzik dinledin.' },
  { id: 'min_5000', cat: 'minutes', subcat: 'A', tier: 2, target: 5000, label: '5.000', unit: 'dakika', title: '5.000 Dakika', desc: 'Toplam 5.000 dakika müzik dinle.', notifyText: '5.000 dakika müzik dinledin.' },
  { id: 'min_10000', cat: 'minutes', subcat: 'A', tier: 2, target: 10000, label: '10.000', unit: 'dakika', title: '10.000 Dakika', desc: 'Toplam 10.000 dakika müzik dinle.', notifyText: '10.000 dakika müzik dinledin.' },
  { id: 'min_25000', cat: 'minutes', subcat: 'A', tier: 3, target: 25000, label: '25.000', unit: 'dakika', title: '25.000 Dakika', desc: 'Toplam 25.000 dakika müzik dinle.', notifyText: '25.000 dakika müzik dinledin.' },
  { id: 'min_50000', cat: 'minutes', subcat: 'A', tier: 3, target: 50000, label: '50.000', unit: 'dakika', title: '50.000 Dakika', desc: 'Toplam 50.000 dakika müzik dinle.', notifyText: '50.000 dakika müzik dinledin.' },
  { id: 'min_100000', cat: 'minutes', subcat: 'A', tier: 4, target: 100000, label: '100.000', unit: 'dakika', title: '100.000 Dakika', desc: 'Toplam 100.000 dakika müzik dinle.', notifyText: '100.000 dakika müzik dinledin.' },

  // Kategori B — Dinlenen Farklı Sanatçılar
  { id: 'art_5', cat: 'artists', subcat: 'B', tier: 1, target: 5, label: '5', unit: 'sanatçı', title: '5 Sanatçı', desc: '5 farklı sanatçıyı gerçek dinleme kaydıyla dinle.', notifyText: '5 farklı sanatçı dinledin.' },
  { id: 'art_10', cat: 'artists', subcat: 'B', tier: 1, target: 10, label: '10', unit: 'sanatçı', title: '10 Sanatçı', desc: '10 farklı sanatçı dinle.', notifyText: '10 farklı sanatçı dinledin.' },
  { id: 'art_25', cat: 'artists', subcat: 'B', tier: 1, target: 25, label: '25', unit: 'sanatçı', title: '25 Sanatçı', desc: '25 farklı sanatçı dinle.', notifyText: '25 farklı sanatçı dinledin.' },
  { id: 'art_50', cat: 'artists', subcat: 'B', tier: 2, target: 50, label: '50', unit: 'sanatçı', title: '50 Sanatçı', desc: '50 farklı sanatçı dinle.', notifyText: '50 farklı sanatçı dinledin.' },
  { id: 'art_100', cat: 'artists', subcat: 'B', tier: 2, target: 100, label: '100', unit: 'sanatçı', title: '100 Sanatçı', desc: '100 farklı sanatçı dinle.', notifyText: '100 farklı sanatçı dinledin.' },
  { id: 'art_250', cat: 'artists', subcat: 'B', tier: 3, target: 250, label: '250', unit: 'sanatçı', title: '250 Sanatçı', desc: '250 farklı sanatçı dinle.', notifyText: '250 farklı sanatçı dinledin.' },
  { id: 'art_500', cat: 'artists', subcat: 'B', tier: 3, target: 500, label: '500', unit: 'sanatçı', title: '500 Sanatçı', desc: '500 farklı sanatçı dinle.', notifyText: '500 farklı sanatçı dinledin.' },
  { id: 'art_1000', cat: 'artists', subcat: 'B', tier: 4, target: 1000, label: '1.000', unit: 'sanatçı', title: '1.000 Sanatçı', desc: '1.000 farklı sanatçı dinle.', notifyText: '1.000 farklı sanatçı dinledin.' },

  // Kategori C — Dinlenen Farklı Şarkılar
  { id: 'trk_10', cat: 'tracks', subcat: 'C', tier: 1, target: 10, label: '10', unit: 'şarkı', title: '10 Şarkı', desc: '10 farklı şarkı dinle.', notifyText: '10 farklı şarkı dinledin.' },
  { id: 'trk_50', cat: 'tracks', subcat: 'C', tier: 1, target: 50, label: '50', unit: 'şarkı', title: '50 Şarkı', desc: '50 farklı şarkı dinle.', notifyText: '50 farklı şarkı dinledin.' },
  { id: 'trk_100', cat: 'tracks', subcat: 'C', tier: 1, target: 100, label: '100', unit: 'şarkı', title: '100 Şarkı', desc: '100 farklı şarkı dinle.', notifyText: '100 farklı şarkı dinledin.' },
  { id: 'trk_250', cat: 'tracks', subcat: 'C', tier: 2, target: 250, label: '250', unit: 'şarkı', title: '250 Şarkı', desc: '250 farklı şarkı dinle.', notifyText: '250 farklı şarkı dinledin.' },
  { id: 'trk_500', cat: 'tracks', subcat: 'C', tier: 2, target: 500, label: '500', unit: 'şarkı', title: '500 Şarkı', desc: '500 farklı şarkı dinle.', notifyText: '500 farklı şarkı dinledin.' },
  { id: 'trk_1000', cat: 'tracks', subcat: 'C', tier: 2, target: 1000, label: '1.000', unit: 'şarkı', title: '1.000 Şarkı', desc: '1.000 farklı şarkı dinle.', notifyText: '1.000 farklı şarkı dinledin.' },
  { id: 'trk_2500', cat: 'tracks', subcat: 'C', tier: 3, target: 2500, label: '2.500', unit: 'şarkı', title: '2.500 Şarkı', desc: '2.500 farklı şarkı dinle.', notifyText: '2.500 farklı şarkı dinledin.' },
  { id: 'trk_5000', cat: 'tracks', subcat: 'C', tier: 4, target: 5000, label: '5.000', unit: 'şarkı', title: '5.000 Şarkı', desc: '5.000 farklı şarkı dinle.', notifyText: '5.000 farklı şarkı dinledin.' },

  // Kategori D — Tek Bir Sanatçıya Ayrılan Süre
  { id: 'sart_1000', cat: 'artist_focus', subcat: 'D', tier: 1, target: 1000, label: '1.000', unit: 'dk / sanatçı', title: 'Sadık Dinleyici', desc: 'Tek bir sanatçıyı en az 1.000 dakika dinle.', notifyText: 'Tek bir sanatçıyı 1.000 dakika dinledin.' },
  { id: 'sart_5000', cat: 'artist_focus', subcat: 'D', tier: 2, target: 5000, label: '5.000', unit: 'dk / sanatçı', title: 'Gerçek Hayran', desc: 'Tek bir sanatçıyı en az 5.000 dakika dinle.', notifyText: 'Tek bir sanatçıyı 5.000 dakika dinledin.' },
  { id: 'sart_10000', cat: 'artist_focus', subcat: 'D', tier: 3, target: 10000, label: '10.000', unit: 'dk / sanatçı', title: 'Sanatçı Tutkunu', desc: 'Tek bir sanatçıyı en az 10.000 dakika dinle.', notifyText: 'Tek bir sanatçıyı 10.000 dakika dinledin.' },
  { id: 'sart_25000', cat: 'artist_focus', subcat: 'D', tier: 3, target: 25000, label: '25.000', unit: 'dk / sanatçı', title: 'Efsane Bağlılık', desc: 'Tek bir sanatçıyı en az 25.000 dakika dinle.', notifyText: 'Tek bir sanatçıyı 25.000 dakika dinledin.' },
  { id: 'sart_50000', cat: 'artist_focus', subcat: 'D', tier: 4, target: 50000, label: '50.000', unit: 'dk / sanatçı', title: 'Ömürlük Dinleyici', desc: 'Tek bir sanatçıyı en az 50.000 dakika dinle.', notifyText: 'Tek bir sanatçıyı 50.000 dakika dinledin.' },

  // Kategori E — Farklı Sanatçılarda Dinleme Süresi
  { id: 'mart_3_1000', cat: 'artist_focus', subcat: 'E', tier: 1, target: 3, minMinutes: 1000, label: '3×1K', unit: 'sanatçı (1.000 dk)', title: 'Üçlü Tutku (1.000 dk)', desc: '3 farklı sanatçıyı ayrı ayrı en az 1.000 dakika dinle.', notifyText: '3 farklı sanatçıyı en az 1.000 dakika dinledin.' },
  { id: 'mart_5_1000', cat: 'artist_focus', subcat: 'E', tier: 2, target: 5, minMinutes: 1000, label: '5×1K', unit: 'sanatçı (1.000 dk)', title: 'Beşli Tutku (1.000 dk)', desc: '5 farklı sanatçıyı ayrı ayrı en az 1.000 dakika dinle.', notifyText: '5 farklı sanatçıyı en az 1.000 dakika dinledin.' },
  { id: 'mart_10_1000', cat: 'artist_focus', subcat: 'E', tier: 3, target: 10, minMinutes: 1000, label: '10×1K', unit: 'sanatçı (1.000 dk)', title: 'Onlu Koleksiyon (1.000 dk)', desc: '10 farklı sanatçıyı ayrı ayrı en az 1.000 dakika dinle.', notifyText: '10 farklı sanatçıyı en az 1.000 dakika dinledin.' },
  { id: 'mart_3_5000', cat: 'artist_focus', subcat: 'E', tier: 2, target: 3, minMinutes: 5000, label: '3×5K', unit: 'sanatçı (5.000 dk)', title: 'Üçlü Ustalar (5.000 dk)', desc: '3 farklı sanatçıyı ayrı ayrı en az 5.000 dakika dinle.', notifyText: '3 farklı sanatçıyı en az 5.000 dakika dinledin.' },
  { id: 'mart_5_5000', cat: 'artist_focus', subcat: 'E', tier: 3, target: 5, minMinutes: 5000, label: '5×5K', unit: 'sanatçı (5.000 dk)', title: 'Beşli Ustalar (5.000 dk)', desc: '5 farklı sanatçıyı ayrı ayrı en az 5.000 dakika dinle.', notifyText: '5 farklı sanatçıyı en az 5.000 dakika dinledin.' },
  { id: 'mart_10_5000', cat: 'artist_focus', subcat: 'E', tier: 4, target: 10, minMinutes: 5000, label: '10×5K', unit: 'sanatçı (5.000 dk)', title: 'Onlu Efsaneler (5.000 dk)', desc: '10 farklı sanatçıyı ayrı ayrı en az 5.000 dakika dinle.', notifyText: '10 farklı sanatçıyı en az 5.000 dakika dinledin.' },

  // Kategori G — Tek Bir Şarkıya Ayrılan Süre (Sanatçı ÷ 5, en fazla 5.000 dk)
  { id: 'strk_200', cat: 'track_focus', subcat: 'G', tier: 1, target: 200, label: '200', unit: 'dk / şarkı', title: 'Tek Şarkı Tutkusu', desc: 'Tek bir şarkıyı en az 200 dakika dinle.', notifyText: 'Tek bir şarkıyı 200 dakika dinledin.' },
  { id: 'strk_500', cat: 'track_focus', subcat: 'G', tier: 2, target: 500, label: '500', unit: 'dk / şarkı', title: 'Şarkı Tutkunu', desc: 'Tek bir şarkıyı en az 500 dakika dinle.', notifyText: 'Tek bir şarkıyı 500 dakika dinledin.' },
  { id: 'strk_1000', cat: 'track_focus', subcat: 'G', tier: 2, target: 1000, label: '1.000', unit: 'dk / şarkı', title: 'Şarkı Bağımlısı', desc: 'Tek bir şarkıyı en az 1.000 dakika dinle.', notifyText: 'Tek bir şarkıyı 1.000 dakika dinledin.' },
  { id: 'strk_2000', cat: 'track_focus', subcat: 'G', tier: 3, target: 2000, label: '2.000', unit: 'dk / şarkı', title: 'Unutulmaz Parça', desc: 'Tek bir şarkıyı en az 2.000 dakika dinle.', notifyText: 'Tek bir şarkıyı 2.000 dakika dinledin.' },
  { id: 'strk_5000', cat: 'track_focus', subcat: 'G', tier: 4, target: 5000, label: '5.000', unit: 'dk / şarkı', title: 'Efsane Şarkı', desc: 'Tek bir şarkıyı en az 5.000 dakika dinle.', notifyText: 'Tek bir şarkıyı 5.000 dakika dinledin.' },

  // Kategori H — Farklı Şarkılarda Dinleme Süresi (Sanatçı ÷ 5, en üst 10×1K)
  { id: 'mtrk_3_200', cat: 'track_focus', subcat: 'H', tier: 1, target: 3, minMinutes: 200, label: '3×200', unit: 'şarkı (200 dk)', title: 'Üçlü Seçki (200 dk)', desc: '3 farklı şarkıyı ayrı ayrı en az 200 dakika dinle.', notifyText: '3 farklı şarkıyı en az 200 dakika dinledin.' },
  { id: 'mtrk_5_200', cat: 'track_focus', subcat: 'H', tier: 2, target: 5, minMinutes: 200, label: '5×200', unit: 'şarkı (200 dk)', title: 'Beşli Seçki (200 dk)', desc: '5 farklı şarkıyı ayrı ayrı en az 200 dakika dinle.', notifyText: '5 farklı şarkıyı en az 200 dakika dinledin.' },
  { id: 'mtrk_10_200', cat: 'track_focus', subcat: 'H', tier: 3, target: 10, minMinutes: 200, label: '10×200', unit: 'şarkı (200 dk)', title: 'Onlu Seçki (200 dk)', desc: '10 farklı şarkıyı ayrı ayrı en az 200 dakika dinle.', notifyText: '10 farklı şarkıyı en az 200 dakika dinledin.' },
  { id: 'mtrk_3_1000', cat: 'track_focus', subcat: 'H', tier: 2, target: 3, minMinutes: 1000, label: '3×1K', unit: 'şarkı (1.000 dk)', title: 'Üçlü Favori (1.000 dk)', desc: '3 farklı şarkıyı ayrı ayrı en az 1.000 dakika dinle.', notifyText: '3 farklı şarkıyı en az 1.000 dakika dinledin.' },
  { id: 'mtrk_5_1000', cat: 'track_focus', subcat: 'H', tier: 3, target: 5, minMinutes: 1000, label: '5×1K', unit: 'şarkı (1.000 dk)', title: 'Beşli Favori (1.000 dk)', desc: '5 farklı şarkıyı ayrı ayrı en az 1.000 dakika dinle.', notifyText: '5 farklı şarkıyı en az 1.000 dakika dinledin.' },
  { id: 'mtrk_10_1000', cat: 'track_focus', subcat: 'H', tier: 4, target: 10, minMinutes: 1000, label: '10×1K', unit: 'şarkı (1.000 dk)', title: 'Onlu Efsane (1.000 dk)', desc: '10 farklı şarkıyı ayrı ayrı en az 1.000 dakika dinle.', notifyText: '10 farklı şarkıyı en az 1.000 dakika dinledin.' },

  // Kategori F — Günlük ve Haftalık Rekorlar
  { id: 'rec_day_60', cat: 'records', subcat: 'F_DAY', tier: 1, target: 60, label: '60 dk', unit: 'günlük rekor', title: '1 Saatlik Gün', desc: 'Tek bir günde en az 60 dakika müzik dinle.', notifyText: 'Bir günde 60 dakika müzik dinledin.' },
  { id: 'rec_day_180', cat: 'records', subcat: 'F_DAY', tier: 2, target: 180, label: '180 dk', unit: 'günlük rekor', title: '3 Saatlik Maraton', desc: 'Tek bir günde en az 180 dakika müzik dinle.', notifyText: 'Bir günde 180 dakika müzik dinledin.' },
  { id: 'rec_day_300', cat: 'records', subcat: 'F_DAY', tier: 3, target: 300, label: '300 dk', unit: 'günlük rekor', title: '5 Saatlik Zirve', desc: 'Tek bir günde en az 300 dakika müzik dinle.', notifyText: 'Bir günde 300 dakika müzik dinledin.' },
  { id: 'rec_week_600', cat: 'records', subcat: 'F_WEEK', tier: 1, target: 600, label: '600 dk', unit: 'haftalık rekor', title: 'Haftalık 10 Saat', desc: 'Tek bir haftada en az 600 dakika müzik dinle.', notifyText: 'Bir haftada 600 dakika müzik dinledin.' },
  { id: 'rec_week_1000', cat: 'records', subcat: 'F_WEEK', tier: 2, target: 1000, label: '1.000 dk', unit: 'haftalık rekor', title: 'Haftalık 1.000 Dakika', desc: 'Tek bir haftada en az 1.000 dakika müzik dinle.', notifyText: 'Bir haftada 1.000 dakika müzik dinledin.' },
  { id: 'rec_week_2000', cat: 'records', subcat: 'F_WEEK', tier: 3, target: 2000, label: '2.000 dk', unit: 'haftalık rekor', title: 'Haftalık 2.000 Dakika', desc: 'Tek bir haftada en az 2.000 dakika müzik dinle.', notifyText: 'Bir haftada 2.000 dakika müzik dinledin.' },

  // Kategori S — Gizli Başarımlar
  { id: 'sec_rain', cat: 'secret', subcat: 'S_RAIN', tier: 2, secret: true, target: 1, label: 'Yağmur', unit: 'gizli koşul', title: 'Yağmur Sesleri', desc: 'Adında yağmur geçen bir şarkı dinle.', notifyText: 'Gizli başarım açıldı: Yağmur Sesleri!' },
  { id: 'sec_weekend_120', cat: 'secret', subcat: 'S_WEEKEND', tier: 2, secret: true, target: 120, label: '120 dk', unit: 'hafta sonu', title: 'Hafta Sonu Maratonu', desc: 'Cumartesi veya Pazar günü tek günde en az 120 dakika dinle.', notifyText: 'Gizli başarım açıldı: Hafta Sonu Maratonu!' },
  { id: 'sec_variety_15', cat: 'secret', subcat: 'S_VARIETY', tier: 2, secret: true, target: 15, label: '15+', unit: 'günlük sanatçı', title: 'Günün Kaşifi', desc: 'Tek bir günde en az 15 farklı sanatçı dinle.', notifyText: 'Gizli başarım açıldı: Günün Kaşifi!' },
  { id: 'sec_midnight_bridge', cat: 'secret', subcat: 'S_MIDNIGHT', tier: 3, secret: true, target: 1, label: '00:00', unit: 'gizli koşul', title: 'Gece Yarısı Köprüsü', desc: 'Tam gece yarısı (23:55 – 00:05) aralığında bir şarkı dinle.', notifyText: 'Gizli başarım açıldı: Gece Yarısı Köprüsü!' },
  { id: 'sec_collab_3', cat: 'secret', subcat: 'S_COLLAB', tier: 1, secret: true, target: 1, label: '3+ Ft.', unit: 'gizli koşul', title: 'Büyük Buluşma', desc: 'En az 3 sanatçının yer aldığı ortak bir şarkı dinle.', notifyText: 'Gizli başarım açıldı: Büyük Buluşma!' },
  { id: 'sec_night_marathon', cat: 'secret', subcat: 'S_NIGHT', tier: 3, secret: true, target: 300, label: '300 dk', unit: 'gece dk', title: 'Gece Yarısı Uykusuzu', desc: 'Gece 00:00 – 04:59 saatleri arasında toplam en az 300 dakika müzik dinle.', notifyText: 'Gizli başarım açıldı: Gece Yarısı Uykusuzu!' },
  { id: 'sec_early_days_30', cat: 'secret', subcat: 'S_EARLY_DAYS', tier: 3, secret: true, target: 30, label: '30 gün', unit: 'sabah günü', title: 'Şafak Nöbetçisi', desc: '30 farklı günde sabah 05:30 – 08:30 arasında müzik dinle.', notifyText: 'Gizli başarım açıldı: Şafak Nöbetçisi!' },
  { id: 'sec_obsessed_15', cat: 'secret', subcat: 'S_REPEAT', tier: 3, secret: true, target: 15, label: '15×', unit: 'aynı gün tekrar', title: 'Bağımlılık Seviyesi', desc: 'Aynı şarkıyı tek bir günde en az 15 kez dinle.', notifyText: 'Gizli başarım açıldı: Bağımlılık Seviyesi!' },
  { id: 'sec_century_track', cat: 'secret', subcat: 'S_TRACK_100', tier: 4, secret: true, target: 100, label: '100×', unit: 'şarkı dinleme', title: 'Yüzlük Şarkı', desc: 'Tek bir şarkıyı toplamda en az 100 kez dinle.', notifyText: 'Gizli başarım açıldı: Yüzlük Şarkı!' },
  { id: 'sec_streak_7', cat: 'secret', subcat: 'S_STREAK', tier: 2, secret: true, target: 7, label: '7 gün', unit: 'kesintisiz seri', title: '7 Günlük Seri', desc: 'Aralıksız 7 gün üst üste her gün müzik dinle.', notifyText: 'Gizli başarım açıldı: 7 Günlük Seri!' },
  { id: 'sec_streak_30', cat: 'secret', subcat: 'S_STREAK', tier: 4, secret: true, target: 30, label: '30 gün', unit: 'kesintisiz seri', title: '30 Günlük Demir Seri', desc: 'Aralıksız 30 gün üst üste her gün müzik dinle.', notifyText: 'Gizli başarım açıldı: 30 Günlük Demir Seri!' },
  { id: 'sec_weekend_300', cat: 'secret', subcat: 'S_WEEKEND', tier: 3, secret: true, target: 300, label: '300 dk', unit: 'hafta sonu', title: 'Hafta Sonu Efsanesi', desc: 'Cumartesi veya Pazar günü tek günde en az 300 dakika müzik dinle.', notifyText: 'Gizli başarım açıldı: Hafta Sonu Efsanesi!' },
  { id: 'sec_monogamy_day', cat: 'secret', subcat: 'S_MONO_DAY', tier: 3, secret: true, target: 1, label: 'Tek Ses', unit: 'gizli koşul', title: 'Tek Sanatçı Günü', desc: 'En az 10 şarkı dinlediğin bir günde tüm şarkıların aynı sanatçıya ait olsun.', notifyText: 'Gizli başarım açıldı: Tek Sanatçı Günü!' },
  { id: 'sec_work_hours', cat: 'secret', subcat: 'S_WORK', tier: 3, secret: true, target: 1000, label: '08–17', unit: 'mesai dk', title: '8–17 Çalışanı', desc: '08:00 – 17:00 saatleri arasında toplam en az 1.000 dakika şarkı dinle.', notifyText: 'Gizli başarım açıldı: 8–17 Çalışanı!' },
  { id: 'sec_overtime', cat: 'secret', subcat: 'S_OVERTIME', tier: 3, secret: true, target: 480, label: '8 sa', unit: 'günlük dk', title: 'Ben Mesaiye Kalıyorum', desc: 'Tek bir günde 8 saat (480 dakika) ve üzeri şarkı dinle.', notifyText: 'Gizli başarım açıldı: Ben Mesaiye Kalıyorum!' },
  { id: 'sec_high_five', cat: 'secret', subcat: 'S_HIGH_FIVE', tier: 4, secret: true, target: 5, label: '5×5 sa', unit: 'ardışık gün', title: 'Çak Bir Beşlik', desc: 'Art arda 5 gün boyunca her gün 5 saat (300 dakika) ve üzeri şarkı dinle.', notifyText: 'Gizli başarım açıldı: Çak Bir Beşlik!' },
  { id: 'sec_happy_new_year', cat: 'secret', subcat: 'S_NEW_YEAR', tier: 2, secret: true, target: 1, label: 'Yeni Yıl', unit: 'gizli koşul', title: 'Happy New Year!', desc: 'Yeni yıla girerken (31 Aralık 23:50 – 00:00 arası) herhangi bir şarkı dinle.', notifyText: 'Gizli başarım açıldı: Happy New Year!' },
  { id: 'sec_full_week', cat: 'secret', subcat: 'S_FULL_WEEK', tier: 2, secret: true, target: 7, label: '7/7', unit: 'haftanın günü', title: 'Tam Hafta', desc: 'Aynı hafta içinde Pazartesi’den Pazar’a 7 günün tamamında müzik dinle.', notifyText: 'Gizli başarım açıldı: Tam Hafta!' },
  { id: 'sec_discipline', cat: 'secret', subcat: 'S_DISCIPLINE', tier: 4, secret: true, target: 1, label: '100%', unit: 'tüm başarımlar', title: 'Disiplin', desc: 'Diğer tüm başarımları tamamla.', notifyText: 'Gizli başarım açıldı: Disiplin! Tüm başarımları tamamladın.' }
 ];

 function splitPipe(v) {
  return String(v || '').split('|').map(x => x.trim()).filter(Boolean);
 }

 function localDayStr(atMs, fmt) {
  if (fmt) return fmt.format(new Date(atMs)).slice(0, 10);
  return new Date(atMs).toISOString().slice(0, 10);
 }

 function weekKeyFromDay(dayStr) {
  const parts = dayStr.split('-').map(Number);
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const dow = (dt.getUTCDay() + 6) % 7; // Monday = 0
  dt.setUTCDate(dt.getUTCDate() - dow);
  return dt.toISOString().slice(0, 10);
 }

 /**
  * Evaluates all achievements deterministically from real listening data.
  * - Deduplicates sync duplicate rows (same trackId within 5s window).
  * - Preserves existing unlockedAt timestamps (never overwrites).
  * - Replays chronological rows to find exact historical unlockedAt when possible.
  * - Never invents unlock dates for summary-only historical achievements.
  */
 function evaluateAchievements(input) {
  const rows = Array.isArray(input?.rows) ? input.rows : [];
  const summary = Array.isArray(input?.summary) ? input.summary : [];
  const existingMap = input?.existingMap || null;
  const tz = input?.tz || 'Europe/Istanbul';

  let fmt = null;
  try {
   fmt = new Intl.DateTimeFormat('sv-SE', {
    timeZone: tz,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
   });
  } catch { fmt = null; }

  const getExisting = id => {
   if (!existingMap) return null;
   if (typeof existingMap.get === 'function') return existingMap.get(id) || null;
   return existingMap[id] || null;
  };

  const trackSet = new Set();
  const trackMs = new Map();
  const trackNames = new Map();
  const artistMs = new Map();
  const artistNames = new Map();
  let totalMs = 0;

  let rainCount = 0, nightMs = 0, earlyCount = 0, maxDayTrackRepeat = 0, maxWeekendDayMin = 0, maxDayUniqueArtists = 0, midnightCount = 0, collab3Count = 0;
  let maxTrackPlays = 0, bestStreak = 0, monoDayCount = 0;
  let workMs = 0, bestFiveHourStreak = 0;
  const trackPlayCounts = new Map();
  const earlyDaysSet = new Set();
  const activeDaysSet = new Set();
  const dayPlayStats = new Map();
  const dayTrackCounts = new Map();
  const dayArtistSets = new Map();
  const RAIN_RE = /(?:ya[gğ]mur|rain(?:ing|y|fall)?|pluie)/i;
  let newYearCount = 0, maxWeekActiveDays = 0;
  const weekDaysMap = new Map();

  // 1. Aggregate past-year summary records (no exact timestamps available)
  for (let i = 0; i < summary.length; i++) {
   const r = summary[i];
   if (!Array.isArray(r)) continue;
   const tid = String(r[1] || '').trim();
   if (!tid) continue;
   const ms = Math.max(0, Number(r[6]) || 0);
   const plays = Math.max(0, Number(r[5]) || 0);
   if (!plays && !ms) continue;
   trackSet.add(tid);
   totalMs += ms;
   trackMs.set(tid, (trackMs.get(tid) || 0) + ms);
   if (r[2] && !trackNames.has(tid)) trackNames.set(tid, String(r[2]));
   const spCnt = (trackPlayCounts.get(tid) || 0) + plays;
   trackPlayCounts.set(tid, spCnt);
   if (spCnt > maxTrackPlays) maxTrackPlays = spCnt;
   if (RAIN_RE.test(String(r[2] || ''))) rainCount++;
   if (Math.max(splitPipe(r[3]).length, splitPipe(r[4]).length) >= 3) collab3Count++;

   const aIds = splitPipe(r[3]);
   const aNms = splitPipe(r[4]);
   const trackName = String(r[2] || '');
   if (RAIN_RE.test(trackName)) rainCount++;
   if (Math.max(aIds.length, aNms.length) >= 3) collab3Count++;
   const len = Math.max(aIds.length, aNms.length);
   for (let j = 0; j < len; j++) {
    const nm = aNms[j] || '';
    const aid = aIds[j] || (nm ? 'name:' + nm.toLowerCase() : '');
    if (!aid) continue;
    if (nm && !artistNames.has(aid)) artistNames.set(aid, nm);
    artistMs.set(aid, (artistMs.get(aid) || 0) + ms);
   }
  }

  // Track which thresholds were already crossed in summary alone (no timestamp -> no fabricated date)
  const unlockedAtMap = new Map();
  const checkThresholds = (isoOrEmpty) => {
   const totalMin = Math.floor(totalMs / 60000);
   const uniqueArts = artistMs.size;
   const uniqueTrks = trackSet.size;

   let maxArtMin = 0;
   for (const ms of artistMs.values()) {
    const m = Math.floor(ms / 60000);
    if (m > maxArtMin) maxArtMin = m;
   }

   for (let i = 0; i < ACHIEVEMENTS.length; i++) {
    const a = ACHIEVEMENTS[i];
    if (unlockedAtMap.has(a.id)) continue;
    let hit = false;
    if (a.subcat === 'A') hit = totalMin >= a.target;
    else if (a.subcat === 'B') hit = uniqueArts >= a.target;
    else if (a.subcat === 'C') hit = uniqueTrks >= a.target;
    else if (a.subcat === 'D') hit = maxArtMin >= a.target;
    else if (a.subcat === 'S_RAIN') hit = rainCount >= a.target;
    else if (a.subcat === 'S_COLLAB') hit = collab3Count >= a.target;
    else if (a.subcat === 'E') {
     let cnt = 0;
     const reqMs = a.minMinutes * 60000;
     for (const ms of artistMs.values()) if (ms >= reqMs) cnt++;
     hit = cnt >= a.target;
    }
    else if (a.subcat === 'G') {
     let maxTMin = 0;
     for (const ms of trackMs.values()) { const m = Math.floor(ms / 60000); if (m > maxTMin) maxTMin = m; }
     hit = maxTMin >= a.target;
    }
    else if (a.subcat === 'H') {
     let cnt = 0;
     const reqMs = a.minMinutes * 60000;
     for (const ms of trackMs.values()) if (ms >= reqMs) cnt++;
     hit = cnt >= a.target;
    }
    if (hit) unlockedAtMap.set(a.id, isoOrEmpty);
   }
  };
  checkThresholds('');

  // 2. Deduplicate and chronologically sort detailed listening rows
  const seenPlayKeys = new Set();
  const cleanRows = [];
  let dedupedCount = 0;

  for (let i = 0; i < rows.length; i++) {
   const r = rows[i];
   if (!Array.isArray(r)) continue;
   const tid = String(r[1] || '').trim();
   if (!tid) continue;
   const atMs = Date.parse(r[0]);
   const playKey = Number.isFinite(atMs) ? `${tid}|${Math.floor(atMs / 5000)}` : `${tid}|${String(r[0] || '')}`;
   if (seenPlayKeys.has(playKey)) {
    dedupedCount++;
    continue;
   }
   seenPlayKeys.add(playKey);
   cleanRows.push({ r, tid, atMs: Number.isFinite(atMs) ? atMs : 0 });
  }
  cleanRows.sort((a, b) => a.atMs - b.atMs);

  // 3. Replay chronologically for exact historical unlock dates + daily/weekly records
  const dayMsMap = new Map();
  const weekMsMap = new Map();
  let bestDayMin = 0, bestDayDate = '';
  let bestWeekMin = 0, bestWeekDate = '';

  for (let i = 0; i < cleanRows.length; i++) {
   const { r, tid, atMs } = cleanRows[i];
   const ms = Math.max(0, Number(r[5]) || 0);
   const iso = String(r[0] || '');

   trackSet.add(tid);
   totalMs += ms;
   trackMs.set(tid, (trackMs.get(tid) || 0) + ms);
   if (r[2] && !trackNames.has(tid)) trackNames.set(tid, String(r[2]));
   const dpCnt = (trackPlayCounts.get(tid) || 0) + 1;
   trackPlayCounts.set(tid, dpCnt);
   if (dpCnt > maxTrackPlays) maxTrackPlays = dpCnt;

   const aIds = splitPipe(r[3]);
   const aNms = splitPipe(r[4]);
   const trackName = String(r[2] || '');
   if (RAIN_RE.test(trackName)) rainCount++;
   if (Math.max(aIds.length, aNms.length) >= 3) collab3Count++;
   const len = Math.max(aIds.length, aNms.length);
   for (let j = 0; j < len; j++) {
    const nm = aNms[j] || '';
    const aid = aIds[j] || (nm ? 'name:' + nm.toLowerCase() : '');
    if (!aid) continue;
    if (nm && !artistNames.has(aid)) artistNames.set(aid, nm);
    artistMs.set(aid, (artistMs.get(aid) || 0) + ms);
   }

   if (atMs > 0) {
    const day = localDayStr(atMs, fmt);
    const week = weekKeyFromDay(day);
    const dMs = (dayMsMap.get(day) || 0) + ms;
    const wMs = (weekMsMap.get(week) || 0) + ms;
    dayMsMap.set(day, dMs);
    weekMsMap.set(week, wMs);

    const dMin = Math.floor(dMs / 60000);
    const wMin = Math.floor(wMs / 60000);
    if (dMin > bestDayMin) { bestDayMin = dMin; bestDayDate = day; }
    if (wMin > bestWeekMin) { bestWeekMin = wMin; bestWeekDate = week; }

    const localStr = fmt ? fmt.format(new Date(atMs)) : new Date(atMs).toISOString().replace('T', ' ').slice(0, 16);
    const hh = Number(localStr.slice(11, 13)) || 0;
    const mm = Number(localStr.slice(14, 16)) || 0;
    const minsOfDay = hh * 60 + mm;
    const dowParts = day.split('-').map(Number);
    const dow = new Date(Date.UTC(dowParts[0], dowParts[1] - 1, dowParts[2])).getUTCDay();

    if (hh >= 0 && hh < 5) nightMs += ms;
    if (hh >= 8 && hh < 17) workMs += ms;
    if (minsOfDay >= 330 && minsOfDay <= 510) { earlyCount++; earlyDaysSet.add(day); }
    activeDaysSet.add(day);
    let wDaySet = weekDaysMap.get(week);
    if (!wDaySet) { wDaySet = new Set(); weekDaysMap.set(week, wDaySet); }
    wDaySet.add(day);
    if (wDaySet.size > maxWeekActiveDays) maxWeekActiveDays = wDaySet.size;
    let dps = dayPlayStats.get(day);
    if (!dps) { dps = { plays: 0, artists: new Set() }; dayPlayStats.set(day, dps); }
    dps.plays++;
    for (let j = 0; j < Math.max(aIds.length, aNms.length); j++) {
     const da = aIds[j] || (aNms[j] ? 'name:' + aNms[j].toLowerCase() : '');
     if (da) dps.artists.add(da);
    }
    if (minsOfDay >= 1435 || minsOfDay <= 5) midnightCount++;
    const mmdd = day.slice(5, 10);
    if ((mmdd === '12-31' && hh === 23 && mm >= 50) || (mmdd === '01-01' && hh === 0 && mm === 0)) newYearCount++;
    if ((dow === 0 || dow === 6) && dMin > maxWeekendDayMin) maxWeekendDayMin = dMin;

    const dtKey = day + '|' + tid;
    const repCnt = (dayTrackCounts.get(dtKey) || 0) + 1;
    dayTrackCounts.set(dtKey, repCnt);
    if (repCnt > maxDayTrackRepeat) maxDayTrackRepeat = repCnt;

    let dArtSet = dayArtistSets.get(day);
    if (!dArtSet) { dArtSet = new Set(); dayArtistSets.set(day, dArtSet); }
    for (let j = 0; j < Math.max(aIds.length, aNms.length); j++) {
     const da = aIds[j] || (aNms[j] ? 'name:' + aNms[j].toLowerCase() : '');
     if (da) dArtSet.add(da);
    }
    if (dArtSet.size > maxDayUniqueArtists) maxDayUniqueArtists = dArtSet.size;

    // Check current streak ending at `day`
    let curStreak = 0;
    const sdParts = day.split('-').map(Number);
    const sd = new Date(Date.UTC(sdParts[0], sdParts[1] - 1, sdParts[2]));
    while (activeDaysSet.has(sd.toISOString().slice(0, 10))) {
     curStreak++;
     sd.setUTCDate(sd.getUTCDate() - 1);
    }
    if (curStreak > bestStreak) bestStreak = curStreak;
    let curFiveStreak = 0;
    const fsd = new Date(Date.UTC(sdParts[0], sdParts[1] - 1, sdParts[2]));
    while ((dayMsMap.get(fsd.toISOString().slice(0, 10)) || 0) >= 300 * 60000) {
     curFiveStreak++;
     fsd.setUTCDate(fsd.getUTCDate() - 1);
    }
    if (curFiveStreak > bestFiveHourStreak) bestFiveHourStreak = curFiveStreak;
    const nightMinNow = Math.floor(nightMs / 60000);
    for (let k = 0; k < ACHIEVEMENTS.length; k++) {
     const a = ACHIEVEMENTS[k];
     if (unlockedAtMap.has(a.id)) continue;
     if (a.subcat === 'F_DAY' && dMin >= a.target) unlockedAtMap.set(a.id, iso);
     else if (a.subcat === 'F_WEEK' && wMin >= a.target) unlockedAtMap.set(a.id, iso);
     else if (a.subcat === 'S_NIGHT' && nightMinNow >= a.target) unlockedAtMap.set(a.id, iso);
     else if (a.subcat === 'S_EARLY' && earlyCount >= a.target) unlockedAtMap.set(a.id, iso);
     else if (a.subcat === 'S_REPEAT' && maxDayTrackRepeat >= a.target) unlockedAtMap.set(a.id, iso);
     else if (a.subcat === 'S_WEEKEND' && maxWeekendDayMin >= a.target) unlockedAtMap.set(a.id, iso);
     else if (a.subcat === 'S_VARIETY' && maxDayUniqueArtists >= a.target) unlockedAtMap.set(a.id, iso);
     else if (a.subcat === 'S_MIDNIGHT' && midnightCount >= a.target) unlockedAtMap.set(a.id, iso);
     else if (a.subcat === 'S_EARLY_DAYS' && earlyDaysSet.size >= a.target) unlockedAtMap.set(a.id, iso);
     else if (a.subcat === 'S_TRACK_100' && maxTrackPlays >= a.target) unlockedAtMap.set(a.id, iso);
     else if (a.subcat === 'S_STREAK' && bestStreak >= a.target) unlockedAtMap.set(a.id, iso);
     else if (a.subcat === 'S_WORK' && Math.floor(workMs / 60000) >= a.target) unlockedAtMap.set(a.id, iso);
     else if (a.subcat === 'S_OVERTIME' && dMin >= a.target) unlockedAtMap.set(a.id, iso);
     else if (a.subcat === 'S_HIGH_FIVE' && bestFiveHourStreak >= a.target) unlockedAtMap.set(a.id, iso);
     else if (a.subcat === 'S_FULL_WEEK' && maxWeekActiveDays >= a.target) unlockedAtMap.set(a.id, iso);
     else if (a.subcat === 'S_NEW_YEAR' && newYearCount >= a.target) unlockedAtMap.set(a.id, iso);
    }
   }

   checkThresholds(iso);
  }

  for (const [dKey, dps] of dayPlayStats.entries()) {
   if (dps.plays >= 10 && dps.artists.size === 1) {
    monoDayCount++;
    for (let k = 0; k < ACHIEVEMENTS.length; k++) {
     const a = ACHIEVEMENTS[k];
     if (a.subcat === 'S_MONO_DAY' && !unlockedAtMap.has(a.id)) {
      unlockedAtMap.set(a.id, dKey + 'T23:59:59.000Z');
     }
    }
   }
  }

  // Final aggregated metrics
  const totalMinutes = Math.floor(totalMs / 60000);
  const uniqueArtists = artistMs.size;
  const uniqueTracks = trackSet.size;

  let topArtistId = '', topArtistName = '', maxArtistMinutes = 0;
  for (const [aid, ms] of artistMs.entries()) {
   const m = Math.floor(ms / 60000);
   if (m > maxArtistMinutes) {
    maxArtistMinutes = m;
    topArtistId = aid;
    topArtistName = artistNames.get(aid) || 'Bilinmeyen sanatçı';
   }
  }

  const countArtistsAt = minMin => {
   const reqMs = minMin * 60000;
   let cnt = 0;
   for (const ms of artistMs.values()) if (ms >= reqMs) cnt++;
   return cnt;
  };

  let topTrackName = '', maxTrackMinutes = 0;
  for (const [tid, ms] of trackMs.entries()) {
   const m = Math.floor(ms / 60000);
   if (m > maxTrackMinutes) {
    maxTrackMinutes = m;
    topTrackName = trackNames.get(tid) || 'Bilinmeyen şarkı';
   }
  }
  const countTracksAt = minMin => {
   const reqMs = minMin * 60000;
   let cnt = 0;
   for (const ms of trackMs.values()) if (ms >= reqMs) cnt++;
   return cnt;
  };

  const results = [];
  const newlyUnlocked = [];

  for (let i = 0; i < ACHIEVEMENTS.length; i++) {
   const def = ACHIEVEMENTS[i];
   let currentValue = 0;
   if (def.subcat === 'A') currentValue = totalMinutes;
   else if (def.subcat === 'B') currentValue = uniqueArtists;
   else if (def.subcat === 'C') currentValue = uniqueTracks;
   else if (def.subcat === 'D') currentValue = maxArtistMinutes;
   else if (def.subcat === 'E') currentValue = countArtistsAt(def.minMinutes);
   else if (def.subcat === 'F_DAY') currentValue = bestDayMin;
   else if (def.subcat === 'F_WEEK') currentValue = bestWeekMin;
    else if (def.subcat === 'S_RAIN') currentValue = rainCount;
    else if (def.subcat === 'S_NIGHT') currentValue = Math.floor(nightMs / 60000);
    else if (def.subcat === 'S_EARLY') currentValue = earlyCount;
    else if (def.subcat === 'S_REPEAT') currentValue = maxDayTrackRepeat;
    else if (def.subcat === 'S_WEEKEND') currentValue = maxWeekendDayMin;
    else if (def.subcat === 'S_VARIETY') currentValue = maxDayUniqueArtists;
    else if (def.subcat === 'S_MIDNIGHT') currentValue = midnightCount;
    else if (def.subcat === 'S_COLLAB') currentValue = collab3Count;
    else if (def.subcat === 'S_EARLY_DAYS') currentValue = earlyDaysSet.size;
    else if (def.subcat === 'S_TRACK_100') currentValue = maxTrackPlays;
    else if (def.subcat === 'S_STREAK') currentValue = bestStreak;
    else if (def.subcat === 'S_MONO_DAY') currentValue = monoDayCount;
    else if (def.subcat === 'G') currentValue = maxTrackMinutes;
    else if (def.subcat === 'H') currentValue = countTracksAt(def.minMinutes);
    else if (def.subcat === 'S_WORK') currentValue = Math.floor(workMs / 60000);
    else if (def.subcat === 'S_OVERTIME') currentValue = bestDayMin;
    else if (def.subcat === 'S_HIGH_FIVE') currentValue = bestFiveHourStreak;
    else if (def.subcat === 'S_NEW_YEAR') currentValue = newYearCount;
    else if (def.subcat === 'S_FULL_WEEK') currentValue = maxWeekActiveDays;

   const computedUnlocked = currentValue >= def.target;
   const prev = getExisting(def.id);
   const prevUnlocked = Boolean(prev && (prev.unlocked === true || prev.unlocked === 'true' || prev.unlocked === '1'));

   // Preserve existing unlocked state & immutable unlockedAt
   const unlocked = prevUnlocked || computedUnlocked;
   let unlockedAt = '';
   if (prevUnlocked) {
    unlockedAt = String(prev.unlockedAt || '');
    if (!unlockedAt && computedUnlocked) {
     unlockedAt = unlockedAtMap.get(def.id) || '';
    }
   } else if (computedUnlocked) {
    unlockedAt = unlockedAtMap.get(def.id) || '';
   }

   const pct = Math.min(100, Math.round((Math.min(currentValue, def.target) / Math.max(1, def.target)) * 100));
   const item = {
    id: def.id,
    cat: def.cat,
    subcat: def.subcat,
    secret: Boolean(def.secret),
    tier: def.tier,
    label: def.label,
    unit: def.unit,
    title: def.title,
    desc: def.desc,
    notifyText: def.notifyText,
    targetValue: def.target,
    currentValue,
    minMinutes: def.minMinutes || 0,
    unlocked,
    unlockedAt,
    pct
   };
   results.push(item);

   if (!prevUnlocked && computedUnlocked) {
    newlyUnlocked.push(item);
   }
  }

  const discIdx = results.findIndex(x => x.subcat === 'S_DISCIPLINE');
  if (discIdx !== -1) {
   const others = results.filter((_, idx) => idx !== discIdx);
   const allOthersUnlocked = others.length > 0 && others.every(x => x.unlocked);
   const prevDisc = getExisting(results[discIdx].id);
   const prevDiscUnlocked = Boolean(prevDisc && (prevDisc.unlocked === true || prevDisc.unlocked === 'true' || prevDisc.unlocked === '1'));
   const discUnlocked = prevDiscUnlocked || allOthersUnlocked;
   results[discIdx].currentValue = allOthersUnlocked ? 1 : 0;
   results[discIdx].unlocked = discUnlocked;
   results[discIdx].pct = allOthersUnlocked ? 100 : Math.min(99, Math.round((others.filter(x => x.unlocked).length / Math.max(1, others.length)) * 100));
   if (prevDiscUnlocked && prevDisc?.unlockedAt) {
    results[discIdx].unlockedAt = String(prevDisc.unlockedAt);
   } else if (allOthersUnlocked) {
    let latestMs = 0, latestIso = '';
    for (const o of others) {
     if (o.unlockedAt) {
      const t = Date.parse(o.unlockedAt);
      if (Number.isFinite(t) && t > latestMs) { latestMs = t; latestIso = o.unlockedAt; }
     }
    }
    results[discIdx].unlockedAt = latestIso;
    if (!prevDiscUnlocked) newlyUnlocked.push(results[discIdx]);
   }
  }

  const unlockedCount = results.filter(x => x.unlocked).length;
  const totalCount = results.length;
  const completionPct = totalCount ? Math.round((unlockedCount / totalCount) * 100) : 0;

  const recentUnlocked = results
   .filter(x => x.unlocked)
   .slice()
   .sort((a, b) => {
    const ta = a.unlockedAt ? Date.parse(a.unlockedAt) : 0;
    const tb = b.unlockedAt ? Date.parse(b.unlockedAt) : 0;
    return (tb - ta) || (b.targetValue - a.targetValue);
   });

  return {
   categories: CATEGORIES,
   achievements: results,
   newlyUnlocked,
   recentUnlocked,
   summary: {
    unlockedCount,
    totalCount,
    completionPct,
    totalMinutes,
    uniqueArtists,
    uniqueTracks,
    topArtistId,
    topArtistName,
    maxArtistMinutes,
    topTrackName,
    maxTrackMinutes,
    bestDayMin,
    bestDayDate,
    bestWeekMin,
    bestWeekDate,
    dedupedCount,
    hasArchiveOnly: summary.length > 0 && cleanRows.length === 0
   }
  };
 }

 return {
  CATEGORIES,
  ACHIEVEMENTS,
  evaluateAchievements
 };
});
