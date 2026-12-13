-- Yoklama kilidi sadece BAŞARILI yoklamadan sonra devreye girsin.
-- Eski benzersizlik kuralları hatalı kod denemelerini (status = 'invalid_code') de sayıyordu;
-- bu yüzden hatalı bir denemeden sonra doğru kodla yoklama verilemiyordu.
-- Supabase → SQL Editor'da bir kez çalıştırın. Tekrar çalıştırmak güvenlidir.

begin;

-- Eski kurallar (constraint olarak da, sadece index olarak da tanımlanmış olabilirler)
alter table public.attendance_logs drop constraint if exists uq_attendance_session_student_no;
alter table public.attendance_logs drop constraint if exists uq_attendance_logs_session_student;
alter table public.attendance_logs drop constraint if exists attendance_logs_session_student_unique;
alter table public.attendance_logs drop constraint if exists attendance_logs_session_user_unique;

drop index if exists public.uq_attendance_session_student_no;
drop index if exists public.uq_attendance_logs_session_student;
drop index if exists public.attendance_logs_session_student_unique;
drop index if exists public.attendance_logs_session_user_unique;

-- Yeni kurallar: bir oturumda her kişi ve her öğrenci numarası için tek BAŞARILI kayıt.
-- Hatalı kod denemeleri bu kurala takılmaz ve kayıtlarda kalır.
create unique index if not exists attendance_logs_session_user_valid_uniq
  on public.attendance_logs (session_id, user_id)
  where status <> 'invalid_code';

create unique index if not exists attendance_logs_session_student_valid_uniq
  on public.attendance_logs (session_id, student_no)
  where status <> 'invalid_code';

commit;
