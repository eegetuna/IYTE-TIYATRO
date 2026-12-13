-- 2. Ekip prova katılım onayı: oyuncu bildirime dokunarak "Geleceğim" der, herkes listeyi görür.
-- Supabase → SQL Editor'da bir kez çalıştırın. Tekrar çalıştırmak güvenlidir.

create table if not exists public.rehearsal_rsvps (
  id uuid primary key default gen_random_uuid(),
  schedule_id uuid not null references public.rehearsal_schedules(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  full_name text,
  status text not null check (status in ('coming', 'not_coming')),
  updated_at timestamptz not null default now(),
  unique (schedule_id, user_id)
);

grant select, insert, update, delete on public.rehearsal_rsvps to authenticated;

alter table public.rehearsal_rsvps enable row level security;

-- Giriş yapmış herkes listeyi görebilir; herkes sadece kendi yanıtını ekleyip değiştirebilir.
drop policy if exists "rehearsal_rsvps_select" on public.rehearsal_rsvps;
create policy "rehearsal_rsvps_select" on public.rehearsal_rsvps
  for select to authenticated using (true);

drop policy if exists "rehearsal_rsvps_insert_own" on public.rehearsal_rsvps;
create policy "rehearsal_rsvps_insert_own" on public.rehearsal_rsvps
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists "rehearsal_rsvps_update_own" on public.rehearsal_rsvps;
create policy "rehearsal_rsvps_update_own" on public.rehearsal_rsvps
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "rehearsal_rsvps_delete_own" on public.rehearsal_rsvps;
create policy "rehearsal_rsvps_delete_own" on public.rehearsal_rsvps
  for delete to authenticated using (user_id = auth.uid());

-- Canlı güncelleme
do $$
begin
  alter publication supabase_realtime add table public.rehearsal_rsvps;
exception when duplicate_object then null;
end $$;
