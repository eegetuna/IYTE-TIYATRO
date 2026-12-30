-- Prova notları: bir nota birden fazla fotoğraf.
-- Supabase → SQL Editor'da bir kez çalıştırın. Tekrar çalıştırmak güvenlidir.
-- Eski notların tek fotoğrafı (image_url) olduğu gibi görünmeye devam eder.

alter table public.rehearsal_notes add column if not exists image_urls text[];

-- Yeni sütun uygulamada hemen tanınsın.
notify pgrst, 'reload schema';
