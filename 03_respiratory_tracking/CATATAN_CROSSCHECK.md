# Catatan belajar crosscheck (boleh dihapus sebelum submit)

Kamu harus bisa **menggambar pipeline di papan** dan menjawab "kenapa" & "apa yang terjadi kalau dibuang".

## Gambar besar
Napas → bahu naik/turun beberapa piksel → ukur posisi vertikal tiap frame → y(t) → bersihkan → cari frekuensi dominan → ×60 = napas/menit.

## Metode A (klasik): Lucas-Kanade 1D
- Dua ROI di garis atas bahu (kiri & kanan), posisi awal dari kotak wajah (bahu ≈ 1 lebar-wajah ke kiri/kanan, ≈ 0,55 lebar-wajah di bawah dagu).
- Tiap frame: asumsi brightness constancy → `It = -Iy·d` → `d = -Σ(Iy·It)/Σ(Iy²)`. Hanya vertikal karena napas menggerakkan bahu naik-turun.
- Pergeseran kecil per frame (<1 px) dijumlahkan (integrasi) jadi posisi. Gerak >3 px/frame dibuang (bukan napas).
- ROI dinormalkan mean/std agar tahan perubahan cahaya & auto-exposure.
- Kenapa ROI di *garis tepi* bahu? LK butuh gradien (tekstur) vertikal; area baju polos tidak punya gradien → Σ(Iy²) kecil → tidak bisa melacak.
- Kelemahan: drift akumulasi, ROI tidak mengikuti bila badan bergeser jauh, sensitif cahaya/baju polos.

## Metode B (pose): MediaPipe titik 11 & 12
- y = rata-rata y bahu kiri & kanan, dibagi lebar bahu (agar tidak bergantung jarak ke kamera).
- Kelebihan: tidak butuh ROI manual, tahan ganti baju/latar. Kelemahan: landmark bergetar (jitter) ±1 px, resolusi kecil, lebih berat.

## Preprocessing & urutannya (dan jika dibuang)
| Langkah | Fungsi | Jika dibuang |
|---|---|---|
| Resample 10 Hz | FPS webcam tidak konstan; FFT/filter butuh sampel seragam | frekuensi salah/bergeser |
| Despike | gerak badan mendadak = lonjakan besar | satu loncatan menutupi gelombang napas, spektrum rusak |
| Detrend linear | buang drift (badan perlahan turun/miring) | energi sangat besar di frekuensi ≈ 0 mendominasi, puncak napas kalah |
| Haluskan 0,5 s | redam noise kamera/jitter frekuensi tinggi | grafik bergerigi, hitung puncak menghasilkan puncak palsu |
| Band-pass 0,1–0,7 Hz | hanya pertahankan frekuensi napas (6–42/mnt); buang drift lambat & getar tangan/jantung/noise | puncak palsu di luar pita, angka tidak stabil |
| filtfilt (maju-mundur) | fase nol → bentuk gelombang tidak bergeser | ada delay/distorsi |
Urutan: resample dulu (agar filter valid) → despike → detrend → haluskan → band-pass → estimasi.
Bukti uji sintetis: tanpa preprocessing, hitung puncak memberi 16–19/mnt padahal sebenarnya 8–12; setelah preprocessing akurat.

## Estimasi laju
- DFT jendela Hann 30 s pada 0,1–0,7 Hz, ambil puncak tertinggi ×60. Jendela 30 s → resolusi 1/30 Hz ≈ 2 napas/menit (grid halus 0,005 Hz untuk interpolasi).
- Jendela terlalu pendek → resolusi kasar; terlalu panjang → lambat bereaksi saat napas berubah.
- Hitung puncak = pembanding; sensitif noise. "Kualitas" = bagian daya spektrum di dekat puncak (rendah → sinyal berantakan).
- Nyquist: napas ≤0,7 Hz, 10 Hz sudah jauh cukup; FPS laptop 10–15 tidak masalah.

## Pertanyaan yang mungkin muncul
1. Kenapa bahu bukan dada? Terlihat jelas, kontras dengan latar, ikut naik.
2. Kenapa band-pass 0,1–0,7? 6–42 napas/menit; dewasa istirahat 12–20.
3. Apa bedanya LK dan frame differencing? LK memberi *besar & arah* pergeseran subpiksel; differencing hanya "ada perubahan".
4. Kenapa FFT, bukan hitung puncak? FFT memakai seluruh jendela → lebih tahan noise; puncak mudah terjebak puncak palsu.
5. Apa yang terjadi kalau orang menggeleng/bergerak? Despike + band-pass meredam, tapi kualitas turun → app menampilkan peringatan.
