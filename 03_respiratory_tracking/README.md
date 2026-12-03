# Tugas 3 — Respiratory Tracking dari Gerak Bahu

IF25-40305 · Individu · Week 12

| | |
|---|---|
| **URL app** | https://s4nd1dev.github.io/stm-if25-40305-123140176/03_respiratory_tracking/ |
| **Video demo** | LINK_VIDEO *(ganti)* |
| **Repo** | https://github.com/S4nd1Dev/stm-if25-40305-123140176/tree/main/03_respiratory_tracking |

App ini membaca webcam secara live, melacak naik-turunnya bahu, mengubahnya jadi sinyal napas, lalu menghitung laju napas (napas per menit). Ada dua metode pelacakan yang bisa dipilih langsung di app: **A (klasik)** dan **B (pose)**.

**Privasi:** semua diproses di browser. Video tidak dikirim ke server dan tidak disimpan. Satu-satunya yang diunduh dari internet adalah file model MediaPipe (dari CDN) saat app dibuka.

## Daftar isi
1. [Cara pakai](#cara-pakai)
2. [Rancangan pipeline](#rancangan-pipeline)
3. [Penjelasan tiap langkah](#penjelasan-tiap-langkah)
4. [Parameter penting](#parameter-penting)
5. [Bukti preprocessing (sebelum vs sesudah)](#bukti-preprocessing-sebelum-vs-sesudah)
6. [Uji mandiri](#uji-mandiri)
7. [Kesimpulan](#kesimpulan)
8. [Keterbatasan](#keterbatasan)
9. [Struktur folder & menjalankan lokal](#struktur-folder--menjalankan-lokal)
10. [Bagian yang dibantu AI](#bagian-yang-dibantu-ai)

## Cara pakai
1. Buka URL di atas lewat Chrome atau Edge, lalu klik **Mulai Kamera** dan izinkan akses kamera.
2. Duduk tegak sekitar 60–100 cm dari kamera. Kepala dan kedua bahu harus terlihat di frame. Usahakan badan diam dan cahaya merata.
3. Tunggu sekitar 12 detik sampai angka laju napas muncul. Sebelum itu app menampilkan status "Mengumpulkan data…".
4. Ganti metode dengan tombol **A · Klasik** atau **B · Pose**. Tingkat preprocessing (0, 1, 2) bisa diganti kapan saja untuk melihat pengaruhnya.
5. Metode A: kotak hijau harus menutupi garis atas bahu. Kalau meleset, geser slider "Jarak ROI" dan "Posisi ROI vertikal", atau klik "Atur ulang ROI dari wajah".
6. Uji mandiri: klik **Mulai uji 60 detik**, hitung napasmu sendiri selama 60 detik, lalu isi hitunganmu. Hasilnya masuk ke tabel otomatis.

Yang tampil di layar: video dengan titik/ROI bahu, grafik sinyal napas 30 detik terakhir (garis abu-abu = sinyal mentah, garis hijau = sinyal setelah preprocessing, titik oranye = puncak), spektrum frekuensi, dan angka laju napas.

## Rancangan pipeline

```
 Webcam (frame + stempel waktu)
        │
        ├── Metode A: 2 ROI di garis atas bahu ─► Lucas-Kanade 1D vertikal ─► jumlahkan pergeseran
        │
        └── Metode B: MediaPipe Pose titik 11 & 12 ─► rata-rata y kiri & kanan
                                  │
                                  ▼
                  y(t) = posisi vertikal bahu (naik = positif),
                  dinormalisasi lebar bahu / jarak antar-ROI
                                  │
                                  ▼
   resample 10 Hz ─► despike ─► detrend linear ─► haluskan 0,5 s ─► band-pass 0,1–0,7 Hz
                                  │
                                  ▼
               jendela 30 detik ─► DFT (Hann) ─► frekuensi puncak × 60
                                  │
                                  ▼
                     napas/menit (+ hitung puncak sebagai pembanding)
```

## Penjelasan tiap langkah

> ⚠️ Bagian ini harus kamu pahami dan sesuaikan dengan kata-katamu sendiri, karena inilah yang ditanyakan saat crosscheck.

### 1. Apa yang dilacak
- **Metode A:** dua kotak ROI di garis atas bahu kiri dan kanan. Posisi awalnya dihitung dari kotak wajah (bahu kira-kira 1 lebar-wajah ke samping dan 0,55 lebar-wajah di bawah dagu), lalu dikunci. Kotak wajah hanya dipakai sekali untuk menaruh ROI, bukan untuk melacak.
  *Alasan:* bahu naik saat menarik napas, terlihat jelas di webcam, dan garis tepinya punya kontras terhadap latar. Pelacak optical flow butuh gradien (perbedaan terang-gelap), dan area baju polos tidak punya itu, jadi ROI diletakkan di garis tepi bahu.
- **Metode B:** landmark 11 (bahu kiri) dan 12 (bahu kanan) dari MediaPipe Pose Landmarker.
  *Alasan:* tidak perlu menentukan ROI, dan tidak bergantung pada warna baju atau latar.

### 2. Dari posisi jadi sinyal y(t)
- **Metode A:** per frame dihitung pergeseran vertikal tiap ROI dengan Lucas-Kanade 1 dimensi: `dy = −Σ(Iy·It) / Σ(Iy²)`. Hasil kiri dan kanan dirata-rata, lalu dijumlahkan dari frame ke frame jadi posisi. Pergeseran lebih dari 3 px per frame dibuang karena itu bukan napas.
  *Alasan vertikal saja:* napas menggerakkan bahu naik-turun, jadi arah lain hanya menambah noise dan beban hitung. *Alasan dijumlahkan:* pergeseran per frame sangat kecil (di bawah 1 px), tapi kalau dijumlahkan tampak sebagai gelombang napas.
- **Metode B:** y = rata-rata y bahu kiri dan kanan.
- **Normalisasi:** dibagi jarak antar-ROI (A) atau lebar bahu (B), supaya ukuran sinyal tidak bergantung pada jarak orang ke kamera. Sebelum dilacak, ROI Metode A juga di-grayscale, di-blur 3×3 (meredam noise kamera), dan dinormalisasi cahayanya (rata-rata 0, simpangan baku 1) supaya tahan perubahan auto-exposure.

### 3. Preprocessing sinyal (urutannya penting)
| Urutan | Langkah | Kenapa | Kalau dibuang |
|---|---|---|---|
| 1 | **Resample 10 Hz** (interpolasi linear pada stempel waktu asli) | FPS webcam tidak konstan, sedangkan filter dan FFT butuh sampel yang jaraknya sama | frekuensi yang terhitung bergeser |
| 2 | **Despike** (potong selisih antar-sampel > 6× median) | gerak badan mendadak menghasilkan loncatan besar yang menutupi gelombang napas | satu loncatan merusak spektrum |
| 3 | **Detrend linear** | membuang drift (badan pelan-pelan turun atau miring) | drift punya energi sangat besar di frekuensi ≈ 0 dan mengalahkan puncak napas |
| 4 | **Haluskan** (moving average 0,5 detik) | meredam noise frekuensi tinggi dan getar landmark | grafik bergerigi, hitung puncak menemukan puncak palsu |
| 5 | **Band-pass 0,1–0,7 Hz** (Butterworth orde 2, dijalankan maju-mundur / filtfilt) | hanya mempertahankan 6–42 napas/menit, membuang drift lambat dan getar cepat | puncak palsu di luar rentang napas, angka tidak stabil |

Filter maju-mundur dipakai supaya fase nol: bentuk gelombang tidak tergeser dan tidak ada delay.

### 4. Menghitung laju napas
- Ambil jendela geser **30 detik** terakhir (angka mulai muncul setelah minimal 12 detik data).
- Hitung spektrum dengan DFT berjendela Hann pada rentang 0,1–0,7 Hz. Frekuensi dengan daya terbesar × 60 = napas per menit.
- Angka diperbarui tiap 1 detik dan dihaluskan dengan EMA (0,6 lama + 0,4 baru) supaya tidak loncat-loncat.
- **Kualitas sinyal** = porsi daya spektrum yang berada di sekitar puncak. Kalau rendah (< 30%), app memberi peringatan.
- **Pembanding:** laju juga dihitung dari jumlah puncak gelombang (jarak minimal 1,5 detik, tinggi > 0,3 × simpangan baku).
  *Alasan FFT jadi angka utama:* memakai seluruh jendela sehingga lebih tahan noise. Hitung puncak mudah terkecoh puncak palsu.
  *Alasan jendela 30 detik:* cukup memuat banyak siklus napas (resolusi frekuensi sekitar 2 napas/menit), tapi masih cukup cepat bereaksi kalau napas berubah.
- Soal FPS: napas ≤ 0,7 Hz, jadi 10 Hz sudah jauh di atas batas Nyquist. FPS laptop yang rendah tidak jadi masalah.

## Parameter penting
| Parameter | Nilai |
|---|---|
| Lebar frame kerja (Metode A) | 320 px |
| Ukuran ROI | 0,8 × lebar wajah (persegi) |
| Jarak ROI dari tengah wajah | 1,0 × lebar wajah (bisa digeser) |
| Posisi ROI di bawah dagu | 0,55 × lebar wajah (bisa digeser) |
| Batas pergeseran valid per frame | 3 px |
| Laju resampling | 10 Hz |
| Despike | 6 × median selisih |
| Moving average | 0,5 detik (5 sampel) |
| Band-pass | 0,1–0,7 Hz, orde 2, filtfilt |
| Jendela estimasi | 30 detik (minimum 12 detik) |
| Pembaruan angka | tiap 1 detik, EMA 0,6 / 0,4 |
| Hitung puncak | jarak minimal 1,5 detik, tinggi > 0,3 × simpangan baku |

## Bukti preprocessing (sebelum vs sesudah)
Grafik di bawah dibuat dengan tombol **Unduh grafik sebelum/sesudah** di app (data yang sama, tiga tahap).

*(Isi: letakkan gambar di folder `img/`, lalu ganti nama file di bawah)*

![Sebelum vs sesudah preprocessing, Metode A](img/sebelum_sesudah_metodeA.png)

| Tahap | Angka FFT | Angka hitung puncak | Hitungan manual |
|---|---|---|---|
| 0 · Mentah | | | |
| 1 · + Detrend & haluskan | | | |
| 2 · + Band-pass | | | |

*(Tulis 1–2 kalimat: apa yang berubah dari grafik dan angkanya.)*

## Uji mandiri
Caranya: tombol **Mulai uji 60 detik**, hitung napas sendiri selama 60 detik sambil app berjalan, lalu bandingkan. Dilakukan untuk napas pelan, normal, dan cepat pada kedua metode.

*(Tempel tabel dari tombol "Salin tabel (Markdown)" di sini.)*

| Metode | Preproc | Kecepatan | Manual | App FFT | App puncak | Galat |
|---|---|---|---|---|---|---|
| | | | | | | |

Rata-rata galat Metode A: … napas/menit · Metode B: … napas/menit

## Kesimpulan
*(Isi setelah uji: metode mana yang lebih akurat dan stabil, preprocessing tahap berapa yang paling baik, dan kenapa. Dasarkan pada tabel di atas.)*

## Keterbatasan
- Bahu harus terlihat jelas. Baju yang warnanya sama dengan latar, atau bahu tertutup rambut, menurunkan akurasi (terutama Metode A).
- Metode A bergantung pada ROI: kalau badan bergeser jauh, ROI tidak ikut dan perlu diatur ulang.
- Gerak badan besar, bicara, atau menggeleng mengganggu sinyal. Kualitas sinyal turun dan app menampilkan peringatan.
- Cahaya yang berkedip atau berubah drastis mengganggu pelacakan.
- Laju di luar 6–42 napas/menit tidak terdeteksi (di luar pita filter).
- Perlu sekitar 12 detik pertama sebelum angka muncul, dan sekitar 30 detik untuk hasil yang stabil.
- Butuh koneksi internet saat pertama dibuka untuk mengunduh model MediaPipe.

## Struktur folder & menjalankan lokal
```
03_respiratory_tracking/
├── index.html        # tampilan app
├── js/
│   ├── app.js        # kamera, tracking A/B, grafik, uji mandiri
│   ├── dsp.js        # Lucas-Kanade 1D, resample, filter, FFT, hitung puncak
│   └── test_dsp.mjs  # uji algoritma dengan sinyal sintetis (node)
├── img/              # grafik sebelum/sesudah dan tangkapan layar
└── README.md
```
Jalankan lokal: buka terminal di folder ini, lalu `python -m http.server 8000` dan buka `http://localhost:8000`. Kamera hanya bisa dipakai di HTTPS atau localhost, jadi jangan buka file `index.html` langsung dari folder.

## Bagian yang dibantu AI
Kode app (antarmuka, akses kamera, penggambaran grafik, integrasi MediaPipe, implementasi filter, FFT, dan Lucas-Kanade) ditulis dengan bantuan AI (Claude). Rancangan pipeline, pemilihan parameter, pengujian, dan analisis hasil adalah bagian saya sendiri.
