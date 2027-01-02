# Kina Pro

Asisten maskot desktop untuk Windows 10/11: alat dokumen PDF, tugas dan kalender, kontrol musik, dan pemantauan sistem dalam satu panel kecil.

<img src="docs/mascot.png" width="180" alt="Maskot Kina">

## Pasang
1. Buka halaman [Releases](../../releases/latest) dan unduh `KinaPro-Setup.exe`.
2. Jalankan installer. Tidak perlu hak administrator.

Installer belum memakai sertifikat penerbit, jadi Windows SmartScreen bisa menampilkan peringatan. Pilih "More info" lalu "Run anyway" bila Anda percaya sumbernya.

## Cara pakai
- Klik maskot untuk membuka panel. Pintasan: `Ctrl+Alt+P`.
- Pindah halaman dengan tombol panah di bawah panel, atau klik titik halaman. Arahkan kursor ke titik untuk melihat ikon dan nama halamannya.
- Seret PDF, gambar, atau berkas Office ke maskot untuk membukanya di tab Dokumen.

## Fitur
| Tab | Isi |
|---|---|
| Pusat Kontrol | Wi-Fi, Bluetooth, volume, kecerahan layar |
| Musik | Putar, jeda, ganti lagu; maskot ikut berjoget |
| Fokus | Timer fokus dan suara latar |
| Aktivitas | Tugas, proyek, tugas berulang, pengingat |
| Catatan | Catatan singkat, ekspor txt |
| Kalkulator | Hitung biasa dan kurs mata uang; panel angka bisa diperbesar |
| Kalender | Acara dan impor `.ics` |
| Rak Paste | Simpan gambar, atau teks yang sering ditempel |
| Kode | Kode login 2 langkah (authenticator) dengan PIN |
| Sistem | Cuaca, peringatan disk, RAM, dan kesehatan disk |
| Dokumen | Alat PDF, gambar, dan Office (di bawah) |
| Customize | Warna, karakter (Kina Neko atau berkas sendiri), ukuran, kecepatan animasi |
| Pengaturan | Pembaruan, cadangan data, jembatan AI (Claude Code), privasi |

<p><img src="docs/control.png" width="240" alt="Pusat Kontrol"> <img src="docs/tasks.png" width="240" alt="Aktivitas"> <img src="docs/calc.png" width="240" alt="Kalkulator"> <img src="docs/settings.png" width="240" alt="Customize"></p>

## Alat dokumen
<img src="docs/docs.png" width="300" alt="Tab Dokumen">

Gabung, pisah, putar, hapus dan urutkan halaman, gambar ke PDF, PDF ke JPG, stempel tanda tangan, tanda tangan digital, Office ke PDF, kompres, dan SCAN dari scanner. Berkas diproses di PC Anda dan berkas asli tidak ditimpa.

Kapsul **PDF / IMG / OFFC** di samping judul memilah alat menurut jenis berkas: PDF berisi semua alat PDF, IMG berisi gambar ke PDF, PDF ke JPG, dan SCAN, OFFC berisi Office ke PDF. Mode terakhir diingat, dan berkas yang diseret ke maskot memindahkan kapsul ke mode yang cocok. Arahkan kursor ke sebuah alat untuk melihat keterangan singkatnya.

Mulai v1.2.5, mode IMG punya **Kompres gambar**, **Edit gambar** (ubah ukuran, putar, balik, potong dengan rasio atau kotak tarik), dan **Ubah format** antar JPG, PNG, WEBP, HEIC, TIFF, BMP, dan GIF; Gambar ke PDF menerima semua format foto. HEIC sebagai hasil butuh ekstensi HEIF dan HEVC dari Microsoft Store. Mode PDF mendapat **Nomor hal.**, **Watermark** (teks atau gambar), **Hitamkan** (halaman bertanda dijadikan gambar sehingga tulisan di bawah kotak hitam benar-benar hilang), **Kunci PDF** (AES-256), dan **Buka kunci** (memakai [qpdf](https://github.com/qpdf/qpdf), Apache-2.0).

Mulai v1.2.6, kotak upload mengecil setelah berkas masuk dan berkas gambar punya thumbnail. **Edit gambar** menjadi satu berkas dengan pratinjau langsung, **Kompres gambar** memakai pilihan Quality hemat 25%, 50%, atau 75% dengan perkiraan ukuran sebelum diproses, dan panel Dokumen membesar otomatis saat berkas masuk.

Mulai v1.2.7, sekali setiap ganti hari kepala Kina muncul di atas tanggal untuk mengecek versi baru: bila sudah terbaru ia pecah jadi percikan petasan, bila ada update ia mengeluarkan kardus yang bisa diketuk untuk mengunduh dan memasang. Fitur ini mengikuti setelan **Cek otomatis tiap hari**. Mulai v1.2.8 tombol **Cek Pembaruan** di Pengaturan juga memutar animasi itu.

Mulai v1.2.9, Kompres gambar menjaga warna PNG, satu PDF bisa ditandatangani digital beberapa kali, dan maskot menerima semua jenis gambar. Tugas memahami kalimat seperti "3 hari lagi" atau "nanti malam". Kalender mendukung acara berulang dari berkas .ics, dan acara buatan sendiri bisa diubah serta diberi pengingat. Pomodoro tetap berjalan saat Kina tidur, dan cadangan harian ikut menyimpan gambar Rak. Mulai v1.2.10 notifikasi Windows tampil dengan nama Kina Pro.

Mulai v1.2.3, setelah sebuah pekerjaan selesai maskot mengeluarkan berkas hasilnya sesuai jenis dan jumlah (PDF atau JPG), dan saat memindai visornya menampilkan garis pindai serta nomor halaman.

### SCAN
Pilih **SCAN**, atur **Simpan sebagai** (PDF satu berkas atau JPG per halaman), lalu tekan **Scan**. Setelah halaman 1, Kina bertanya sekali: **Selesai & simpan** atau **Scan halaman 2**. Halaman berikutnya cukup lewat bar kecil di panel, yang juga punya **Ulangi halaman terakhir** dan **Batalkan semua** (keduanya minta konfirmasi). Selama scan, alat lain dikunci, tetapi warna dan resolusi tetap bisa diubah. Halaman PDF seukuran kertas yang dipindai, tanpa margin (mulai v1.1.8). Hasil PDF langsung dibuka di aplikasi bawaan; hasil JPG membuka foldernya. Tersedia mulai v1.1.7.

Bila scanner punya flatbed dan feeder, muncul pilihan **Sumber kertas** (mulai v1.2.0). Dengan **Feeder**, tombol **Scan semua lembar** menarik seluruh tumpukan sekali tekan, lalu pilih **Selesai & simpan** atau **Scan tumpukan lagi** (maksimal 100 halaman per berkas). Pilihan Warna dan Resolusi baru diterapkan ke scanner mulai v1.2.0. Versi 1.2.0 gagal scan pada scanner yang mengirim gambar BMP (misalnya Brother); gunakan v1.2.1 atau lebih baru.

### Folder hasil
Semua hasil dikumpulkan di folder `Results`, dengan subfolder per alat. Pilih lokasinya lewat kartu **Folder hasil**; tombol **Pindahkan** memindahkan folder beserta hasil di dalamnya. Tombol ikon folder di samping Proses membuka `Results`.

- PDF ke JPG: PDF lebih dari satu halaman mendapat folder sendiri.
- Office ke PDF memerlukan Microsoft Office, LibreOffice, atau WPS (yang teruji baru Microsoft Office).
- Tanda tangan digital memakai sertifikat buatan sendiri, untuk pemakaian pribadi; pembaca PDF tidak otomatis mempercayainya.
- Kompres mode maksimal membuat teks tidak bisa diseleksi.
- Gambar ke PDF "Sesuai gambar" memakai ukuran asli gambar menurut DPI-nya, paling besar seukuran A4.
- Stempel dan tanda tangan digital tetap tegak di halaman PDF yang diputar.
- Berkas yang dilepas ke maskot saat Kina sedang memproses akan menunggu, lalu masuk setelah selesai.

## Pembaruan
Buka Pengaturan lalu Cek Pembaruan. Mulai v1.1.4, update bisa diunduh dan dipasang dari dalam app, dan diperiksa dengan tanda tangan Ed25519 sebelum dipasang. Pengguna v1.1.3 ke bawah perlu memasang v1.1.4 secara manual sekali.

Selama mengunduh, tombol terisi sesuai persen dan cincin biru di badan maskot ikut terisi. Mulai v1.2.2, kartu Pembaruan juga menampilkan ukuran terunduh, kecepatan, dan sisa waktu (dengan peringatan bila jaringan lambat), dan installer sisa update lama di folder Temp dihapus otomatis. Mulai update dari v1.1.6, maskot berkemas ke kardus sebelum dipasang, lalu jendela progres kecil muncul selama Kina Pro tertutup. Setelah dibuka lagi, maskot keluar dari kardus: badge hijau bila berhasil, merah bila versi tidak berubah.

## Sinkronisasi dengan akun Google
Mulai v1.3.0, di Pengaturan, di bawah kartu Umum, tekan **Masuk dengan Google** untuk menyamakan tugas, proyek, catatan, acara, riwayat kalkulator, dan warna tema antar komputer. Data disimpan di folder khusus aplikasi di Google Drive milik Anda; Kina Pro tidak dapat membuka berkas Drive yang lain. Sifatnya pilihan. Lihat [kebijakan privasi](https://sikoteng1.github.io/KinaPro-Release/privacy.html).

Mulai v1.3.0 layar edit tugas juga punya tombol perbesar.

## Jaringan dan speed test
Mulai v1.4.0, baris atas panel menampilkan kecepatan yang sedang terpakai dalam Mbps. Ketuk ikonnya untuk melihat nama jaringan, sinyal, dan hasil tes terakhir, atau jalankan speed test [Fast.com](https://fast.com) langsung di dalam panel. Tes mulai otomatis dan memakai kuota internet.

## Rak Paste, Kode, dan Privasi
Mulai v1.5.0, halaman Rak punya pilihan **Gambar** dan **Teks**. Di Teks, tekan **Tempel** untuk menyimpan isi clipboard, lalu klik kartunya untuk menyalin lagi. Maksimal 100 teks; yang disematkan tidak ikut terhapus. Kina Pro tidak merekam riwayat clipboard.

Halaman **Kode** menampilkan kode login 2 langkah. Buat PIN (minimal 6), lalu impor `authenticator.txt` dari menu Backup di ekstensi [Authenticator](https://github.com/Authenticator-Extension/Authenticator), atau pindai QR akun (termasuk ekspor Google Authenticator) dengan webcam. Tombol pindai hanya muncul bila ada webcam. Halaman ini bisa juga dibuka dengan Windows Hello. PIN tidak bisa dipulihkan, dan kunci akun tidak ikut sinkronisasi, cadangan, atau ekspor, jadi simpan cadangannya di tempat lain.

Di Pengaturan ada kartu **Privasi** yang menjelaskan data apa disimpan di mana.

Mulai v1.5.0 karakter Robot Visor dan jembatan Antigravity dihapus. Pengaturan hook Claude Code yang sudah terpasang tetap jalan.

## Data
Centang **Buka otomatis saat Windows menyala** di Pengaturan mengatur apakah Kina Pro ikut terbuka; mulai v1.2.1 centang itu juga mengikuti Startup apps di Task Manager.

Mulai v1.2.5 SCAN mengingat scanner terakhir dan langsung memilihnya saat Kina dibuka selama masih terhubung; memilih lanjut ke halaman berikutnya tidak lagi langsung memindai, dan **Ulangi halaman terakhir** menjadi **Hapus halaman terakhir**.

Mulai v1.2.4 ada pilihan **Mode hemat RAM** di Pengaturan, bagian Umum: Kina berjalan tanpa GPU sehingga memakai RAM lebih sedikit, dan panel terbuka tanpa animasi liquid. Berlaku setelah aplikasi dibuka ulang dan mati secara bawaan.

Data tersimpan di `%APPDATA%\KinaProData`. **Ekspor semua data** bisa menyertakan folder `Results` (menjadi `.zip`); saat impor, Anda memilih tempat menaruhnya. Cadangan harian otomatis belum mencakup `Results`. Fitur seperti cuaca, kurs, kalender daring, dan cek pembaruan memerlukan internet.

## Kode sumber
Mulai v1.5.0 kode sumbernya ada di repositori ini: aplikasi Electron 33 dengan JavaScript biasa, tanpa langkah kompilasi.

```
npm ci
npm start
```

- Data: `%APPDATA%\KinaProData` (ganti dengan env `KINAPRO_DATA`).
- Masuk dengan Google butuh OAuth client milik sendiri di `src/google_client.json`. Berkas itu tidak ikut di repositori; tanpa berkas itu fiturnya tidak aktif.

| Berkas | Peran |
|---|---|
| `src/main.js` | Proses utama, jendela, tray, IPC, jembatan AI, update |
| `src/app.js`, `hub.html` | Panel dan tab |
| `src/mascot.*`, `mascot_docs.*` | Maskot dan animasi dokumen |
| `src/docs.js`, `pdf_worker.js`, `raster.*` | Alat dokumen |
| `src/kode_*.js`, `hello.js` | Halaman Kode dan Windows Hello |
| `src/paste_*.js` | Rak Paste |
| `src/updater.js`, `update_key.js` | Unduh dan verifikasi update |
| `build/` | Merakit dan menandatangani installer |

Installer dibuat dengan `node build/make-installer.js` (perlu [Inno Setup 6](https://jrsoftware.org/isinfo.php)).

### Membuat versi sendiri
Ganti nama, maskot, dan ikon (lihat di bawah). Ganti juga alamat rilis di `src/main.js` dan `src/updater.js`, serta kunci publik di `src/update_key.js` (buat dengan `node build/keygen.js`). Tanpa itu, versi Anda akan menawarkan update resmi Kina Pro.

## Lisensi
Kode memakai lisensi [MIT](LICENSE). **Maskot Kina Neko dan nama "Kina" dalam segala bentuk tidak termasuk**, lihat [MASKOT-DAN-NAMA.md](MASKOT-DAN-NAMA.md). Pustaka di `src/vendor` mengikuti lisensinya masing-masing.
