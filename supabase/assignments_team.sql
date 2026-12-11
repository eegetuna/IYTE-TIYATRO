-- Roller ve Ekipler: her atamanın hangi ekibe (oyuna) ait olduğunu saklar.
-- Supabase → SQL Editor'da bir kez çalıştırın. Tekrar çalıştırmak güvenlidir.

alter table public.assignments add column if not exists team text;

-- Mevcut atamaları, atanan kişinin rolüne göre doldur (boş olanlar).
update public.assignments a
set team = case
  when p.role in ('team_2', 'director_2') then '2. Ekip'
  when p.role in ('team_1', 'director_1', 'reji') then '1. Ekip'
end
from public.profiles p
where p.id = a.user_id
  and a.team is null
  and p.role in ('team_1', 'team_2', 'director_1', 'director_2', 'reji');
