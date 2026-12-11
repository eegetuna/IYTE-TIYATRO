-- Roller ve Ekipler: oyuncu başına kostüm / ihtiyaç listesi ve notlar (fotoğraflı).
-- Supabase → SQL Editor'da bir kez çalıştırın. Tekrar çalıştırmak güvenlidir.

-- Kostüm / ihtiyaç listesi maddeleri (yapılacaklar listesi)
create table if not exists public.assignment_items (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  label text not null,
  is_done boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- Oyuncuya özel notlar ve fotoğraflar
create table if not exists public.assignment_notes (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  author_name text,
  note_text text,
  image_url text,
  created_at timestamptz not null default now()
);

create index if not exists assignment_items_assignment_idx on public.assignment_items (assignment_id);
create index if not exists assignment_notes_assignment_idx on public.assignment_notes (assignment_id);

-- Giriş yapmış kullanıcılara tablo izni (yeni Supabase projelerinde otomatik verilmiyor;
-- eksik olursa "permission denied for table ..." hatası alınır).
grant select, insert, update, delete on public.assignment_items to authenticated;
grant select, insert, update, delete on public.assignment_notes to authenticated;

-- Sadece giriş yapmış kullanıcılar erişebilir (kim neyi düzenleyebilir, uygulamada kontrol edilir).
alter table public.assignment_items enable row level security;
alter table public.assignment_notes enable row level security;

drop policy if exists "assignment_items_authenticated" on public.assignment_items;
create policy "assignment_items_authenticated" on public.assignment_items
  for all to authenticated using (true) with check (true);

drop policy if exists "assignment_notes_authenticated" on public.assignment_notes;
create policy "assignment_notes_authenticated" on public.assignment_notes
  for all to authenticated using (true) with check (true);

-- Canlı güncelleme (başka biri işaretleyince ekranda anında değişsin)
do $$
begin
  begin
    alter publication supabase_realtime add table public.assignment_items;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.assignment_notes;
  exception when duplicate_object then null;
  end;
end $$;
