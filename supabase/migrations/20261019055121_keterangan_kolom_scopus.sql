-- =====================================================================
-- Prototype database LRI — 4. Keterangan kolom publikasi sesuai
-- kebijakan Elsevier untuk data Scopus di sistem institusi
-- (https://dev.elsevier.com/ir_cris_vivo.html)
-- =====================================================================

comment on column public.publikasi.jumlah_sitasi is
  'Jumlah sitasi per publikasi boleh ditampilkan. Penjumlahan banyak publikasi (misalnya total sitasi per pusat) hanya untuk analisis internal, bukan tampilan publik (kebijakan Elsevier).';
comment on column public.publikasi.kata_kunci is
  'Kata kunci penulis. Tidak termasuk kolom yang disebut boleh ditampilkan dalam kebijakan Elsevier; perlakukan seperti abstrak (analisis internal saja).';
comment on column public.publikasi.tautan_scopus is
  'Tautan ke halaman publikasi di Scopus. Sertakan setiap kali data ditampilkan, bersama keterangan "Sumber: Scopus".';
