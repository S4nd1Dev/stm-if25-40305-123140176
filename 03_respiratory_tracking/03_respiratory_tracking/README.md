# Tugas 3 — Respiratory Tracking dari Gerak Bahu

**URL app:** https://USERNAME.github.io/NAMA-REPO/03_respiratory_tracking/   ← *(ganti)*
**Video demo:** LINK_VIDEO   ← *(ganti)*

Webcam live → lacak bahu → sinyal napas y(t) → laju napas (napas/menit).
Semua diproses **di browser** (JavaScript). Video **tidak dikirim ke server dan tidak disimpan**.

## Cara pakai
1. Buka URL di Chrome/Edge (HTTPS), klik **Mulai Kamera**, izinkan kamera.
2. Duduk tegak ±60–100 cm dari kamera; kepala dan kedua bahu terlihat; diam.
3. Tunggu ±12 detik sampai angka muncul. Ganti metode A/B dan tingkat preprocessing (0/1/2) lewat tombol.
4. Metode A: kotak hijau harus menutupi garis atas bahu. Geser slider bila meleset.
5. Uji mandiri: tombol **Mulai uji 60 detik**, hitung napasmu, isi hitungan → baris tabel otomatis.

Menjalankan lokal: `python -m http.server` di folder ini, buka `http://localhost:8000` (kamera boleh di localhost).

## Rancangan Pipeline
> ⚠️ **TULIS ULANG bagian ini dengan bahasamu sendiri** setelah memahami `CATATAN_CROSSCHECK.md`. Ini yang dinilai & ditanyakan saat crosscheck.

```
Webcam ─► [Lacak bahu] ─► y(t) per frame ─► resample 10 Hz ─► despike ─► detrend ─► haluskan ─► band-pass 0,1–0,7 Hz ─► FFT puncak ─► napas/menit
            A: LK 1D            (+ stempel waktu)
            B: Pose 11 & 12
```

| Langkah | Pilihan | Alasan (isi sendiri) |
|---|---|---|
| ROI / titik | A: 2 ROI kiri-kanan di garis atas bahu, ditempatkan dari kotak wajah · B: landmark 11 & 12 | … |
| Gerak → sinyal | A: Lucas-Kanade 1D vertikal, pergeseran per-frame dijumlahkan · B: rata-rata y bahu kiri-kanan | … |
| Normalisasi | A: dibagi jarak antar-ROI, ROI dinormalkan mean/std · B: dibagi lebar bahu | … |
| Resampling 10 Hz | stempel waktu asli tidak seragam | … |
| Despike | potong lonjakan antar-sampel > 6× median | … |
| Detrend + haluskan 0,5 s | buang drift posisi badan | … |
| Band-pass 0,1–0,7 Hz (filtfilt) | hanya frekuensi napas (6–42/menit), tanpa pergeseran fase | … |
| Laju napas | puncak spektrum DFT (jendela Hann, 30 s); pembanding: hitung puncak | … |

## Parameter penting
Jendela 30 detik (minimum 12 detik) · resampling 10 Hz · band-pass orde 2 × filtfilt (0,1–0,7 Hz) · despike k=6 · smoothing 0,5 s · frame kerja Metode A 320 px · angka diperbarui tiap 1 detik dengan EMA (0,6/0,4).

## Bukti preprocessing (sebelum vs sesudah)
*(Isi: gambar dari tombol “Unduh grafik sebelum/sesudah”, simpan ke `img/`)*

![sebelum-sesudah](img/sebelum_sesudah_metodeA.png)

| Tahap | Angka FFT | Angka puncak | Manual |
|---|---|---|---|
| 0 Mentah | | | |
| 1 + detrend | | | |
| 2 + band-pass | | | |

## Uji mandiri
*(Tempel tabel dari tombol “Salin tabel (Markdown)”: minimal pelan/normal/cepat × metode A/B)*

## Kesimpulan
*(Metode terbaik, preprocessing terbaik, kenapa — berdasar tabel di atas)*

## Keterbatasan
*(Contoh: bahu tertutup rambut/baju tak kontras, kamera bergerak, cahaya berkedip, napas > 42/menit di luar pita, perlu ±12 detik awal)*

## Bagian yang dibantu AI
Kode UI, akses kamera, penggambaran grafik, integrasi MediaPipe, dan implementasi filter/FFT ditulis dengan bantuan AI (Claude). Rancangan pipeline, pemilihan parameter, dan pengujian dilakukan sendiri.
