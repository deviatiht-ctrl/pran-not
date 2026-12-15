-- Minimal university reference table required by onboarding's autocomplete.
-- The app also includes a local indicative list and accepts free text.
create table if not exists public.pran_not_universities (
  id text primary key check (id ~ '^[a-z0-9_]{2,40}$'),
  short_name text not null check (char_length(short_name) between 2 and 40),
  name text not null check (char_length(name) between 2 and 160),
  city text,
  aliases text[] not null default '{}',
  position int not null default 100,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.pran_not_universities (id, short_name, name, city, aliases, position) values
  ('ueh', 'UEH', 'Université d''État d''Haïti', 'Port-au-Prince', array['UEH','UEHCHCL','UEHFMP','UEHEDSEC','FAMV','FDSE','ENS','INAGHEI'], 1),
  ('quisqueya', 'UniQ', 'Université Quisqueya', 'Port-au-Prince', array['QUISQUEYA','QUISKEYA','UNIQ'], 2),
  ('unitech', 'UNITECH', 'Université de Technologie d''Haïti', 'Port-au-Prince', array['UNITECH','UNITEC'], 3),
  ('undh', 'UNDH', 'Université Notre-Dame d''Haïti', 'Port-au-Prince', array['UNDH'], 4),
  ('uneph', 'UNEPH', 'Université Épiscopale d''Haïti', 'Port-au-Prince', array['UNEPH'], 5),
  ('unasmoh', 'UNASMOH', 'Université Américaine des Sciences Modernes d''Haïti', 'Port-au-Prince', array['UNASMOH'], 6),
  ('unica', 'UNICA', 'Université Caraïbe', 'Port-au-Prince', array['UNICA','UNIVERSITECARAIBE'], 7),
  ('upnch', 'UPNCH', 'Université Publique du Nord au Cap-Haïtien', 'Cap-Haïtien', array['UPNCH','UPNC'], 8),
  ('upag', 'UPAG', 'Université Publique de l''Artibonite aux Gonaïves', 'Gonaïves', array['UPAG'], 9),
  ('upsac', 'UPSAC', 'Université Publique du Sud aux Cayes', 'Les Cayes', array['UPSAC'], 10),
  ('upc', 'UPC', 'Université Publique du Centre', 'Hinche', array['UPC'], 11),
  ('auc', 'AUC', 'Université Américaine des Cayes', 'Les Cayes', array['AUC','UAC'], 12),
  ('unm', 'UNM', 'Université Nelson Mandela', null, array['UNM'], 13),
  ('unif', 'UNIF', 'Université Fondwa', 'Fondwa', array['UNIF'], 14)
on conflict (id) do update set
  short_name = excluded.short_name,
  name = excluded.name,
  city = excluded.city,
  aliases = excluded.aliases,
  position = excluded.position,
  is_active = true;

alter table public.pran_not_profiles
  add column if not exists university_id text references public.pran_not_universities(id) on delete set null;
create index if not exists pran_not_profiles_university_idx on public.pran_not_profiles(university_id);

alter table public.pran_not_universities enable row level security;
drop policy if exists "pran_not_universities_select" on public.pran_not_universities;
create policy "pran_not_universities_select" on public.pran_not_universities
  for select to anon, authenticated using (true);
drop policy if exists "pran_not_universities_admin" on public.pran_not_universities;
create policy "pran_not_universities_admin" on public.pran_not_universities
  for all to authenticated using (public.pran_not_is_admin()) with check (public.pran_not_is_admin());
grant select on public.pran_not_universities to anon, authenticated;
grant insert, update, delete on public.pran_not_universities to authenticated;
