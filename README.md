# Kina Pro

Asisten maskot desktop untuk Windows 10/11: alat dokumen PDF, tugas dan kalender, kontrol musik, dan pemantauan sistem dalam satu panel kecil.

<img src="docs/mascot.png" width="180" alt="Maskot Kina">

## Pasang
1. Buka halaman [Releases](../../releases/latest) dan unduh `KinaPro-Setup.exe`.
2. Jalankan installer. Tidak perlu hak administrator.

Installer belum memakai sertifikat penerbit, jadi Windows SmartScreen bisa menampilkan peringatan. Pilih "More info" lalu "Run anyway" bila Anda percaya sumbernya.

## Cara pakai
- Klik maskot untuk membuka panel. Pintasan: `Ctrl+Alt+P`.
- Pindah halaman dengan tombol panah di bawah panel.
- Seret PDF, gambar, atau berkas Office ke maskot untuk membukanya di tab Dokumen.

## Fitur
| Tab | Isi |
|---|---|
| Pusat Kontrol | Wi-Fi, Bluetooth, volume, kecerahan layar |
| Musik | Putar, jeda, ganti lagu; maskot ikut berjoget |
| Fokus | Timer fokus dan suara latar |
| Aktivitas | Tugas, proyek, tugas berulang, pengingat |
| Catatan | Catatan singkat, ekspor txt |
| Kalkulator | Hitung biasa dan kurs mata uang |
| Kalender | Acara dan impor `.ics` |
| Rak gambar | Simpan gambar sementara |
| Sistem | Cuaca, peringatan disk, RAM, dan kesehatan disk |
| Dokumen | Alat PDF (di bawah) |
| Customize | Warna, karakter, ukuran, kecepatan animasi |
| Pengaturan | Pembaruan, cadangan data, jembatan AI (Claude Code, Antigravity) |

<p><img src="docs/control.png" width="240" alt="Pusat Kontrol"> <img src="docs/tasks.png" width="240" alt="Aktivitas"> <img src="docs/calc.png" width="240" alt="Kalkulator"> <img src="docs/settings.png" width="240" alt="Customize"></p>

## Alat dokumen
<img src="docs/docs.png" width="300" alt="Tab Dokumen">

Gabung, pisah, putar, hapus dan urutkan halaman, gambar ke PDF, PDF ke JPG, stempel tanda tangan, tanda tangan digital, Office ke PDF, kompres, dan pindai. Berkas diproses di PC Anda dan berkas asli tidak ditimpa.

### Folder hasil
Semua hasil dikumpulkan di folder `Results`, dengan subfolder per alat. Pilih lokasinya lewat kartu **Folder hasil**; tombol **Pindahkan** memindahkan folder beserta hasil di dalamnya. Tombol ikon folder di samping Proses membuka `Results`.

- PDF ke JPG: PDF lebih dari satu halaman mendapat folder sendiri.
- Office ke PDF memerlukan Microsoft Office, LibreOffice, atau WPS (yang teruji baru Microsoft Office).
- Tanda tangan digital memakai sertifikat buatan sendiri, untuk pemakaian pribadi; pembaca PDF tidak otomatis mempercayainya.
- Kompres mode maksimal membuat teks tidak bisa diseleksi.

## Pembaruan
Buka Pengaturan lalu Cek Pembaruan. Mulai v1.1.4, update bisa diunduh dan dipasang dari dalam app, dan diperiksa dengan tanda tangan Ed25519 sebelum dipasang. Pengguna v1.1.3 ke bawah perlu memasang v1.1.4 secara manual sekali.

## Data
Data tersimpan di `%APPDATA%\KinaProData`. **Ekspor semua data** bisa menyertakan folder `Results` (menjadi `.zip`); saat impor, Anda memilih tempat menaruhnya. Cadangan harian otomatis belum mencakup `Results`. Fitur seperti cuaca, kurs, kalender daring, dan cek pembaruan memerlukan internet.

Kode sumber tidak dipublikasikan di repositori ini.
