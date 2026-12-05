# Tugas 3 — Respiratory Tracking dari Gerak Bahu

IF25-40305 · Sistem Teknologi Multimedia · Individu · Week 12

| | |
|---|---|
| **URL app** | https://s4nd1dev.github.io/stm-if25-40305-123140176/03_respiratory_tracking/ |
| **Video demo** | https://youtu.be/FZruBccoiXE |
| **Folder tugas** | https://github.com/S4nd1Dev/stm-if25-40305-123140176/tree/main/03_respiratory_tracking |
| **Platform deploy** | GitHub Pages (HTTPS, tanpa login) |

App ini membaca webcam secara live, melacak naik-turunnya bahu, mengubahnya menjadi sinyal napas, lalu menghitung laju napas (napas per menit). Ada dua metode pelacakan yang bisa dipilih langsung di app: **A (klasik)** dan **B (pose)**.

**Privasi:** semua pemrosesan terjadi di browser. Video tidak dikirim ke server dan tidak disimpan. Yang diunduh dari internet hanya file model MediaPipe (dari CDN) saat app dibuka.

## Ringkasan hasil
- **Metode terbaik: B (pose).** Pada napas pelan, galatnya hanya **+0,4 napas/menit** (app 10,4 vs manual 10).
- **Preprocessing terbaik: tahap 2** (despike → detrend → haluskan → band-pass 0,1–0,7 Hz → FFT jendela 30 detik). FFT dipilih sebagai angka utama, hitung puncak hanya pembanding karena kurang andal.
- **Kelemahan utama:** napas cepat dan dangkal (±36/menit) tidak terdeteksi stabil karena gerak bahunya hampir sama kecil dengan noise. Metode A juga tidak stabil (sempat melompat ke dua kali lipat).
- Galat rata-rata absolut uji mandiri: **Metode B = 12,1** napas/menit, **Metode A = 6,6** napas/menit (hanya satu uji, lihat catatan di bagian uji mandiri).

## Daftar isi
1. [Cara pakai](#cara-pakai)
2. [Rancangan pipeline](#rancangan-pipeline)
3. [Penjelasan tiap langkah](#penjelasan-tiap-langkah)
4. [Parameter penting](#parameter-penting)
5. [Bukti preprocessing (sebelum vs sesudah)](#bukti-preprocessing-sebelum-vs-sesudah)
6. [Uji mandiri](#uji-mandiri)
7. [Analisis hasil](#analisis-hasil)
8. [Kesimpulan](#kesimpulan)
9. [Keterbatasan](#keterbatasan)
10. [Struktur folder dan menjalankan lokal](#struktur-folder-dan-menjalankan-lokal)
11. [Bagian yang dibantu AI](#bagian-yang-dibantu-ai)

## Cara pakai
1. Buka URL di atas dengan Chrome atau Edge, klik **Mulai Kamera**, lalu izinkan akses kamera.
2. Duduk tegak sekitar 60–100 cm dari kamera. Kepala dan kedua bahu harus terlihat. Usahakan badan diam dan cahaya merata.
3. Tunggu sekitar 12 detik sampai angka laju napas muncul. Sebelum itu app menampilkan status "Mengumpulkan data…".
4. Ganti metode dengan tombol **A · Klasik** atau **B · Pose**. Tingkat preprocessing (0, 1, 2) bisa diganti kapan saja untuk melihat pengaruhnya pada grafik dan angka.
5. Metode A: kotak hijau harus menutupi garis atas bahu. Kalau meleset, geser slider "Jarak ROI" dan "Posisi ROI vertikal", atau klik "Atur ulang ROI dari wajah".
6. Uji mandiri: klik **Mulai uji 60 detik**, hitung napasmu sendiri selama 60 detik, lalu isi hitunganmu. Hasilnya masuk ke tabel otomatis.

Yang tampil di layar: video dengan titik/ROI bahu, grafik sinyal napas 30 detik terakhir (garis abu-abu = sinyal mentah, garis hijau = sinyal setelah preprocessing, titik oranye = puncak), spektrum frekuensi, dan angka laju napas dengan indikator kualitas sinyal.

## Rancangan pipeline

```
 Webcam (frame + stempel waktu)
        │
        ├── Metode A: 2 ROI di garis atas bahu ─► Lucas-Kanade 1D vertikal ─► jumlahkan pergeseran
        │
        └── Metode B: MediaPipe Pose titik 11 & 12 ─► rata-rata y bahu kiri & kanan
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

### 1. Apa yang dilacak
- **Metode A:** dua kotak ROI di garis atas bahu kiri dan kanan. Posisi awalnya dihitung dari kotak wajah (bahu kira-kira 1 lebar-wajah ke samping dan 0,55 lebar-wajah di bawah dagu), lalu dikunci. Face detector hanya dipakai sekali untuk menaruh ROI, bukan untuk melacak bahu.
  *Alasan:* bahu naik saat menarik napas, terlihat jelas di webcam, dan garis tepinya kontras terhadap latar. Optical flow butuh gradien (beda terang-gelap), dan baju polos tidak punya itu, jadi ROI diletakkan di garis tepi bahu.
- **Metode B:** landmark 11 (bahu kiri) dan 12 (bahu kanan) dari MediaPipe Pose Landmarker.
  *Alasan:* tidak perlu menentukan ROI dan tidak bergantung pada warna baju atau latar.

### 2. Dari posisi menjadi sinyal y(t)
- **Metode A:** per frame dihitung pergeseran vertikal tiap ROI dengan Lucas-Kanade 1 dimensi: `dy = −Σ(Iy·It) / Σ(Iy²)`. Hasil kiri dan kanan dirata-rata, lalu dijumlahkan dari frame ke frame menjadi posisi. Pergeseran lebih dari 3 px per frame dibuang karena bukan napas.
  *Alasan vertikal saja:* napas menggerakkan bahu naik-turun, arah lain hanya menambah noise dan beban hitung. *Alasan dijumlahkan:* pergeseran per frame sangat kecil (di bawah 1 px), tetapi jika dijumlahkan tampak sebagai gelombang napas.
- **Metode B:** y = rata-rata y bahu kiri dan kanan.
- **Normalisasi:** dibagi jarak antar-ROI (A) atau lebar bahu (B), agar ukuran sinyal tidak bergantung pada jarak orang ke kamera. Sebelum dilacak, ROI Metode A juga di-grayscale, di-blur 3×3 (meredam noise kamera), dan dinormalisasi cahayanya (rata-rata 0, simpangan baku 1) supaya tahan perubahan auto-exposure.

### 3. Preprocessing sinyal (urutannya penting)
| Urutan | Langkah | Kenapa | Kalau dibuang |
|---|---|---|---|
| 1 | **Resample 10 Hz** (interpolasi linear pada stempel waktu asli) | FPS webcam tidak konstan, sedangkan filter dan FFT butuh sampel berjarak sama | frekuensi yang terhitung bergeser |
| 2 | **Despike** (potong selisih antar-sampel > 6× median) | gerak badan mendadak menghasilkan loncatan besar yang menutupi gelombang napas | satu loncatan merusak spektrum |
| 3 | **Detrend linear** | membuang drift (badan pelan-pelan turun atau miring) | drift berenergi sangat besar di frekuensi ≈ 0 dan mengalahkan puncak napas |
| 4 | **Haluskan** (moving average 0,5 detik) | meredam noise frekuensi tinggi dan getar landmark | grafik bergerigi, hitung puncak menemukan puncak palsu |
| 5 | **Band-pass 0,1–0,7 Hz** (Butterworth orde 2, maju-mundur / filtfilt) | hanya mempertahankan 6–42 napas/menit, membuang ayunan lambat dan getar cepat | puncak palsu di luar rentang napas, angka tidak stabil |

Filter maju-mundur dipakai supaya fase nol: bentuk gelombang tidak tergeser dan tidak ada delay.

### 4. Menghitung laju napas
- Ambil jendela geser **30 detik** terakhir (angka mulai muncul setelah minimal 12 detik data).
- Hitung spektrum dengan DFT berjendela Hann pada rentang 0,1–0,7 Hz. Frekuensi dengan daya terbesar × 60 = napas per menit.
- Angka diperbarui tiap 1 detik dan dihaluskan dengan EMA (0,6 lama + 0,4 baru) agar tidak loncat-loncat.
- **Kualitas sinyal** = porsi daya spektrum di sekitar puncak. Jika rendah (< 30%), app memberi peringatan.
- **Pembanding:** laju juga dihitung dari jumlah puncak gelombang (jarak minimal 1,5 detik, tinggi > 0,3 × simpangan baku).
  *Alasan FFT jadi angka utama:* memakai seluruh jendela sehingga lebih tahan noise. Hitung puncak mudah terkecoh puncak palsu (terbukti di bagian bukti di bawah).
  *Alasan jendela 30 detik:* cukup memuat banyak siklus napas (resolusi frekuensi sekitar 2 napas/menit) tetapi masih cukup cepat bereaksi bila napas berubah.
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
Rekaman sinyal mentah dari app disimpan di folder [`data/`](data/) (`A_pelan.csv`, `B_pelan.csv`, `B_cepat.csv`, 45 detik tiap rekaman). Gambar di bawah dibuat dari CSV tersebut dengan modul `js/dsp.js` yang sama dengan yang dipakai app, untuk **30 detik terakhir** tiap rekaman. Tiga tahap dihitung pada data yang sama.

**Metode B · napas pelan (manual 10/menit)**
![B pelan](img/sebelum_sesudah_B_pelan.png)

**Metode B · napas cepat (manual 36/menit)**
![B cepat](img/sebelum_sesudah_B_cepat.png)

**Metode A · napas pelan (manual 11/menit)**
![A pelan](img/sebelum_sesudah_A_pelan.png)

| Rekaman | Tahap 0 mentah (FFT / puncak) | Tahap 1 + detrend (FFT / puncak) | Tahap 2 + band-pass (FFT / puncak) | Manual |
|---|---|---|---|---|
| B · pelan | 10,8 / 21,5 | 10,8 / 17,3 | 10,8 / 17,4 | 10 |
| B · cepat | 34,2 / 17,7 | 6,0 / 21,9 | 34,2 / 26,5 | 36 |
| A · pelan | 23,1 / 23,1 | 22,8 / 19,9 | 22,8 / 22,4 | 11 |

Yang bisa dibaca dari bukti ini:
- **Preprocessing membuat sinyal jauh lebih bersih.** Pada gambar, tahap 0 bergerigi dan tertutup drift, tahap 2 menunjukkan gelombang yang jelas.
- **Tahap 1 saja tidak cukup.** Pada B · cepat, tanpa band-pass FFT jatuh ke 6,0, yaitu batas bawah pita (ayunan badan yang lambat), sedangkan setelah band-pass kembali ke 34,2 (manual 36). Jadi band-pass diperlukan.
- **FFT jauh lebih stabil daripada hitung puncak.** Hitung puncak berubah-ubah antar tahap dan sering meleset (mis. B · pelan 17,4 padahal manual 10), sedangkan FFT konsisten 10,8. Karena itu FFT dijadikan angka utama.
- **Preprocessing tidak selalu mengubah FFT.** Pada B · pelan dan B · cepat tahap 0 sudah memberi FFT yang sama dengan tahap 2 untuk jendela ini. Manfaat terbesarnya ada pada kebersihan sinyal dan kestabilan angka dari waktu ke waktu.
- **Metode A pada rekaman ini menunjukkan sekitar 22–23/menit, kira-kira dua kali manual (11).** Lihat analisis di bawah.

## Uji mandiri
Caranya: tombol **Mulai uji 60 detik**, hitung napas sendiri selama 60 detik sambil app berjalan, lalu bandingkan. Kolom "App FFT" adalah rata-rata 10 estimasi terakhir saat uji selesai, "App puncak" adalah hasil hitung puncak pada saat itu. Semua uji memakai preprocessing tahap 2.

**Uji utama**

| Metode | Preproc | Kecepatan | Manual | App FFT | App puncak | Galat |
|---|---|---|---|---|---|---|
| A klasik | 2 | pelan | 11 | 17.6 | 22.1 | +6.6 |
| B pose | 2 | pelan | 10 | 10.4 | 17.8 | +0.4 |
| B pose | 2 | cepat | 36 | 12.3 | 24.2 | −23.7 |

- Galat rata-rata absolut **Metode B = (0,4 + 23,7) / 2 = 12,1** napas/menit.
- Galat **Metode A = 6,6** napas/menit (satu uji).
- Galat napas pelan saja: Metode B 0,4 dan Metode A 6,6.

**Uji awal (percobaan pertama, dicatat apa adanya)**

| Metode | Preproc | Kecepatan | Manual | App FFT | App puncak | Galat |
|---|---|---|---|---|---|---|
| A klasik | 2 | pelan | 20 | 14.3 | 14.3 | −5.7 |
| B pose | 2 | normal | 24 | 16.4 | 19.6 | −7.6 |
| B pose | 2 | cepat | 53 | 11.8 | 14.7 | −41.2 |

Uji awal ini kurang andal sebagai tolok ukur: hitungan manual 53 napas/menit berada di luar rentang filter (maks. 42/menit) dan kemungkinan salah hitung, serta label "pelan" untuk 20 napas/menit tidak tepat. Pengujian diulang dengan hitungan yang lebih hati-hati (tabel uji utama).

## Analisis hasil
Dengan estimasi bergulir (jendela 30 detik, digeser tiap 5 detik) pada rekaman di `data/`:

- **B · pelan:** stabil di **10–11** napas/menit sepanjang rekaman. Ini hasil terbaik dan sesuai hitungan manual.
- **B · cepat:** tidak stabil. Estimasi bergeser dari sekitar 8, ke 19–20, lalu 34 pada jendela terakhir. Napas cepat biasanya dangkal, sehingga gerak bahunya sangat kecil dan hampir sama dengan getaran landmark pose (jitter). Di spektrum, puncak terbesar hanya memegang sekitar 2–3% daya total (tidak ada puncak yang dominan), sehingga angka mudah berpindah-pindah.
- **A · pelan:** 30 detik pertama stabil di 13–14 (cukup dekat dengan manual 11), lalu melompat ke ±22 yang hampir tepat dua kali lipat. Rata-rata dari estimasi yang mencampur kedua kondisi itulah yang muncul sebagai 17,6 di tabel. Dugaan: gerakan badan atau komponen harmonik ikut terbaca oleh Lucas-Kanade pada ROI. Ini belum diselidiki lebih jauh.
- **Eksperimen pembobotan spektrum (tidak dipakai).** Saya mencoba mengalikan daya spektrum dengan frekuensi agar frekuensi rendah tidak mendominasi. Napas cepat membaik (B · cepat menjadi 35–36), tetapi napas pelan rusak (B · pelan bergeser ke 19–25 di beberapa jendela). Tidak ada satu pembobotan yang memperbaiki keduanya, dan memaksakannya hanya dari tiga rekaman berisiko overfitting, sehingga tidak dipakai di app.

## Kesimpulan
- **Metode terbaik: B (pose).** Pada napas pelan galatnya 0,4 napas/menit dan estimasinya stabil. Metode A (klasik) lebih bergantung pada penempatan ROI, tekstur baju, dan gerak badan, sehingga kurang stabil (galat 6,6 pada napas pelan dan sempat melompat dua kali lipat).
- **Preprocessing terbaik: tahap 2.** Resample, despike, detrend, penghalusan, lalu band-pass membuat sinyal paling bersih, dan band-pass terbukti penting agar FFT tidak jatuh ke ayunan lambat (kasus B · cepat tahap 1 = 6,0).
- **Estimator terbaik: FFT** pada jendela 30 detik, bukan hitung puncak. Hitung puncak mudah terkecoh puncak palsu.
- **Batasan hasil:** app andal untuk napas pelan sampai normal, tetapi belum andal untuk napas cepat dan dangkal.

## Keterbatasan
- Napas cepat dan dangkal (sekitar 30 napas/menit ke atas) tidak terdeteksi stabil pada kedua metode karena amplitudo gerak bahu mendekati noise.
- Laju di luar 6–42 napas/menit tidak terdeteksi karena berada di luar pita filter.
- Bahu harus terlihat jelas. Baju yang warnanya sama dengan latar, atau bahu tertutup rambut, menurunkan akurasi (terutama Metode A).
- Metode A bergantung pada ROI: bila badan bergeser jauh, ROI tidak ikut dan perlu diatur ulang. Hasilnya juga sempat tidak stabil (lompatan ke dua kali lipat).
- Gerak badan besar, bicara, atau menggeleng mengganggu sinyal. Kualitas sinyal turun dan app menampilkan peringatan.
- Cahaya yang berkedip atau berubah drastis mengganggu pelacakan.
- Pada Metode A, rekaman tercatat sekitar 47 sampel/detik padahal webcam umumnya 30 fps, artinya sebagian frame yang sama terhitung dua kali. Pengaruhnya pada hasil kecil, tetapi belum diperbaiki.
- Jumlah uji mandiri masih sedikit (satu uji per kondisi), sehingga galat rata-rata hanya gambaran kasar, bukan hasil statistik.
- Perlu sekitar 12 detik sebelum angka muncul dan sekitar 30 detik untuk hasil yang stabil.
- Butuh koneksi internet saat pertama dibuka untuk mengunduh model MediaPipe.

## Struktur folder dan menjalankan lokal
```
03_respiratory_tracking/
├── index.html        # tampilan app
├── js/
│   ├── app.js        # kamera, tracking A/B, grafik, uji mandiri
│   ├── dsp.js        # Lucas-Kanade 1D, resample, filter, FFT, hitung puncak
│   └── test_dsp.mjs  # uji algoritma dengan sinyal sintetis (node)
├── data/             # rekaman sinyal mentah (CSV) dari uji mandiri
├── img/              # grafik sebelum/sesudah
└── README.md
```
Jalankan lokal: buka terminal di folder ini, lalu `python -m http.server 8000` dan buka `http://localhost:8000`. Kamera hanya bisa dipakai di HTTPS atau localhost, jadi jangan membuka `index.html` langsung dari folder. Uji algoritma sintetis: `node js/test_dsp.mjs`.

## Bagian yang dibantu AI
Kode app (antarmuka, akses kamera, penggambaran grafik, integrasi MediaPipe, serta implementasi filter, FFT, dan Lucas-Kanade) ditulis dengan bantuan AI (Claude). Pembuatan ulang gambar sebelum/sesudah dari CSV juga dibantu AI. Rancangan pipeline, pemilihan parameter, pengujian mandiri, dan analisis hasil adalah bagian saya sendiri.
