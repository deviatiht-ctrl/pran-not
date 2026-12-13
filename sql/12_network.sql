-- =====================================================================
-- PRAN NÒT - 12_network.sql
-- Rezo etidyan : inivèsite ofisyèl, kominote otomatik (fakilte /
-- inivèsite / fakilte+inivèsite), gwoup ak demann pou antre, koneksyon
-- ant etidyan, mesaj prive, chat gwoup an tan reyèl ak fichye pataje.
-- Migration idempotente : ka egzekite plizyè fwa. Egzekite apre 01–11.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Inivèsite ofisyèl
-- ---------------------------------------------------------------------
create or replace function public.pran_not_norm_key(p text)
returns text
language sql
immutable
as $$
  select regexp_replace(
    translate(upper(coalesce(p, '')), 'ÀÁÂÃÄÈÉÊËÌÍÎÏÒÓÔÕÖÙÚÛÜÇ', 'AAAAAEEEEIIIIOOOOOUUUUC'),
    '[^A-Z0-9]', '', 'g');
$$;

create table if not exists public.pran_not_universities (
  id          text primary key check (id ~ '^[a-z0-9_]{2,40}$'),
  short_name  text not null check (char_length(short_name) between 2 and 40),
  name        text not null check (char_length(name) between 2 and 160),
  city        text,
  aliases     text[] not null default '{}',
  position    int not null default 100,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

insert into public.pran_not_universities (id, short_name, name, city, aliases, position) values
  ('ueh', 'UEH', 'Université d''État d''Haïti', 'Pòtoprens', array['UEH','UEHCHCL','UEHFMP','UEHEDSEC','FAMV','FDSE','ENS','INAGHEI','UNIVERSITEDETATDHAITI'], 1),
  ('quisqueya', 'UniQ', 'Université Quisqueya', 'Pòtoprens', array['QUISQUEYA','QUISKEYA','UNIQ','UNIVERSITEQUISQUEYA'], 2),
  ('unitech', 'UNITECH', 'Université de Technologie d''Haïti', 'Pòtoprens', array['UNITECH','UNITEC','UNIVERSITEDETECHNOLOGIEDHAITI'], 3),
  ('undh', 'UNDH', 'Université Notre-Dame d''Haïti', 'Pòtoprens', array['UNDH','UNIVERSITENOTREDAMEDHAITI'], 4),
  ('uneph', 'UNEPH', 'Université Épiscopale d''Haïti', 'Pòtoprens', array['UNEPH','UNIVERSITEEPISCOPALEDHAITI'], 5),
  ('unasmoh', 'UNASMOH', 'Université Américaine des Sciences Modernes d''Haïti', 'Pòtoprens', array['UNASMOH'], 6),
  ('unica', 'UNICA', 'Université Caraïbe', 'Pòtoprens', array['UNICA','UNIVERSITECARAIBE'], 7),
  ('upnch', 'UPNCH', 'Université Publique du Nord au Cap-Haïtien', 'Okap', array['UPNCH','UPNC'], 8),
  ('upag', 'UPAG', 'Université Publique de l''Artibonite aux Gonaïves', 'Gonayiv', array['UPAG'], 9),
  ('upsac', 'UPSAC', 'Université Publique du Sud aux Cayes', 'Okay', array['UPSAC'], 10),
  ('upc', 'UPC', 'Université Publique du Centre', 'Ench', array['UPC','UNIVERSITEPUBLIQUEDUCENTREUPC'], 11),
  ('auc', 'AUC', 'American University of the Caribbean', 'Okay', array['AUC'], 12),
  ('unm', 'UNM', 'Université Nelson Mandela', null, array['UNIVERSITENELSONMANDELA'], 13),
  ('unif', 'UNIF', 'Université de Fondwa', 'Fondwa', array['UNIF','UNIVERSITEDEFONDWAUNIF2004'], 14)
on conflict (id) do nothing;

alter table public.pran_not_profiles
  add column if not exists university_id text references public.pran_not_universities(id) on delete set null,
  add column if not exists network_visible boolean not null default true;
create index if not exists pran_not_profiles_university_idx on public.pran_not_profiles(university_id);

create or replace function public.pran_not_match_university(p_raw text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select u.id from public.pran_not_universities u
   where u.is_active and public.pran_not_norm_key(p_raw) <> ''
     and (public.pran_not_norm_key(p_raw) = any(u.aliases)
          or public.pran_not_norm_key(p_raw) = public.pran_not_norm_key(u.short_name)
          or public.pran_not_norm_key(p_raw) = public.pran_not_norm_key(u.name))
   order by u.position
   limit 1;
$$;

-- ---------------------------------------------------------------------
-- 2. Gwoup : kominote, mesaj prive, règ pou antre
-- ---------------------------------------------------------------------
alter table public.pran_not_study_groups alter column owner_id drop not null;
alter table public.pran_not_study_groups
  add column if not exists kind text not null default 'custom',
  add column if not exists join_policy text,
  add column if not exists faculty_id text references public.pran_not_faculties(id) on delete set null,
  add column if not exists university_id text references public.pran_not_universities(id) on delete set null,
  add column if not exists community_key text,
  add column if not exists color text,
  add column if not exists last_message_at timestamptz;

-- Ansyen gwoup yo te prive (kòd sèlman) : yo rete konsa.
update public.pran_not_study_groups set join_policy = 'invite' where join_policy is null;
alter table public.pran_not_study_groups alter column join_policy set default 'invite';
alter table public.pran_not_study_groups alter column join_policy set not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'pran_not_study_groups_kind_check') then
    alter table public.pran_not_study_groups add constraint pran_not_study_groups_kind_check
      check (kind in ('custom', 'faculty', 'university', 'unifac', 'direct'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'pran_not_study_groups_join_policy_check') then
    alter table public.pran_not_study_groups add constraint pran_not_study_groups_join_policy_check
      check (join_policy in ('open', 'request', 'invite'));
  end if;
  alter table public.pran_not_study_groups drop constraint if exists pran_not_study_groups_owner_check;
  alter table public.pran_not_study_groups add constraint pran_not_study_groups_owner_check
    check (kind <> 'custom' or owner_id is not null);
end;
$$;
create unique index if not exists pran_not_groups_community_key_idx on public.pran_not_study_groups(community_key) where community_key is not null;
create index if not exists pran_not_groups_kind_idx on public.pran_not_study_groups(kind, join_policy);

alter table public.pran_not_group_members add column if not exists last_read_at timestamptz;

-- Kreyatè gwoup pèsonèl la vin pwopriyetè (kominote yo pa gen pwopriyetè)
create or replace function public.pran_not_after_group_created()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.owner_id is not null and new.kind = 'custom' then
    insert into public.pran_not_group_members (group_id, user_id, role) values (new.id, new.owner_id, 'owner')
    on conflict do nothing;
  end if;
  return null;
end;
$$;

-- Etidyan pa ka kreye kominote / mesaj prive dirèkteman
create or replace function public.pran_not_groups_guard()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  -- Fonksyon SECURITY DEFINER yo (kominote, mesaj prive) kouri kòm pwopriyetè a
  if current_user not in ('authenticated', 'anon') or public.pran_not_is_admin() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.kind := 'custom';
    new.community_key := null;
    new.last_message_at := null;
  else
    new.kind := old.kind;
    new.community_key := old.community_key;
    new.owner_id := old.owner_id;
    new.invite_code := old.invite_code;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_pran_not_groups_guard on public.pran_not_study_groups;
create trigger trg_pran_not_groups_guard before insert or update on public.pran_not_study_groups
  for each row execute function public.pran_not_groups_guard();

create or replace function public.pran_not_is_group_moderator(p_group uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.pran_not_is_admin() or exists (
    select 1 from public.pran_not_group_members gm
     where gm.group_id = p_group and gm.user_id = auth.uid() and gm.role in ('owner', 'editor')
  );
$$;

-- ---------------------------------------------------------------------
-- 3. Kominote otomatik
-- ---------------------------------------------------------------------
create or replace function public.pran_not_ensure_community(p_kind text, p_faculty text, p_university text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text;
  v_name text;
  v_id uuid;
  v_fac public.pran_not_faculties;
  v_uni public.pran_not_universities;
begin
  if p_faculty is not null then select * into v_fac from public.pran_not_faculties where id = p_faculty; end if;
  if p_university is not null then select * into v_uni from public.pran_not_universities where id = p_university; end if;

  if p_kind = 'faculty' and v_fac.id is not null then
    v_key := 'fac:' || v_fac.id; v_name := v_fac.name_ht;
  elsif p_kind = 'university' and v_uni.id is not null then
    v_key := 'uni:' || v_uni.id; v_name := v_uni.short_name || ' — ' || v_uni.name;
  elsif p_kind = 'unifac' and v_fac.id is not null and v_uni.id is not null and v_fac.id <> 'autre' then
    v_key := 'unifac:' || v_uni.id || ':' || v_fac.id; v_name := v_fac.name_ht || ' · ' || v_uni.short_name;
  else
    return null;
  end if;

  select id into v_id from public.pran_not_study_groups where community_key = v_key;
  if v_id is null then
    insert into public.pran_not_study_groups (owner_id, name, kind, join_policy, faculty_id, university_id, community_key)
    values (null, left(v_name, 80), p_kind, 'open', v_fac.id, v_uni.id, v_key)
    on conflict (community_key) where community_key is not null do nothing
    returning id into v_id;
    if v_id is null then
      select id into v_id from public.pran_not_study_groups where community_key = v_key;
    end if;
  end if;
  return v_id;
end;
$$;

create or replace function public.pran_not_sync_user_communities(
  p_user uuid, p_old_fac text, p_old_uni text, p_new_fac text, p_new_uni text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old text[] := array[]::text[];
  v_new text[] := array[]::text[];
  v_id uuid;
begin
  if p_old_fac is not null then v_old := v_old || ('fac:' || p_old_fac); end if;
  if p_old_uni is not null then v_old := v_old || ('uni:' || p_old_uni); end if;
  if p_old_fac is not null and p_old_uni is not null then v_old := v_old || ('unifac:' || p_old_uni || ':' || p_old_fac); end if;
  if p_new_fac is not null then v_new := v_new || ('fac:' || p_new_fac); end if;
  if p_new_uni is not null then v_new := v_new || ('uni:' || p_new_uni); end if;
  if p_new_fac is not null and p_new_uni is not null then v_new := v_new || ('unifac:' || p_new_uni || ':' || p_new_fac); end if;

  delete from public.pran_not_group_members gm
   using public.pran_not_study_groups g
   where gm.group_id = g.id and gm.user_id = p_user
     and g.community_key = any(v_old) and not (g.community_key = any(v_new));

  foreach v_id in array array[
    public.pran_not_ensure_community('faculty', p_new_fac, null),
    public.pran_not_ensure_community('university', null, p_new_uni),
    public.pran_not_ensure_community('unifac', p_new_fac, p_new_uni)
  ] loop
    if v_id is not null then
      insert into public.pran_not_group_members (group_id, user_id, role) values (v_id, p_user, 'viewer')
      on conflict do nothing;
    end if;
  end loop;
end;
$$;

create or replace function public.pran_not_profiles_university_before()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.university_id is null and nullif(btrim(coalesce(new.university, '')), '') is not null
     and (tg_op = 'INSERT' or new.university is distinct from old.university) then
    new.university_id := public.pran_not_match_university(new.university);
  end if;
  return new;
end;
$$;
drop trigger if exists trg_pran_not_profiles_university_before on public.pran_not_profiles;
create trigger trg_pran_not_profiles_university_before before insert or update of university, university_id on public.pran_not_profiles
  for each row execute function public.pran_not_profiles_university_before();

create or replace function public.pran_not_profiles_communities_after()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.onboarded then
      perform public.pran_not_sync_user_communities(new.id, null, null, new.faculty_id, new.university_id);
    end if;
  elsif new.onboarded and (
        new.faculty_id is distinct from old.faculty_id
     or new.university_id is distinct from old.university_id
     or new.onboarded is distinct from old.onboarded) then
    perform public.pran_not_sync_user_communities(
      new.id,
      case when old.onboarded then old.faculty_id end,
      case when old.onboarded then old.university_id end,
      new.faculty_id, new.university_id);
  end if;
  return null;
end;
$$;
drop trigger if exists trg_pran_not_profiles_communities_after on public.pran_not_profiles;
create trigger trg_pran_not_profiles_communities_after after insert or update of faculty_id, university_id, onboarded on public.pran_not_profiles
  for each row execute function public.pran_not_profiles_communities_after();

-- ---------------------------------------------------------------------
-- 4. Demann pou antre nan gwoup
-- ---------------------------------------------------------------------
create table if not exists public.pran_not_group_requests (
  id          uuid primary key default gen_random_uuid(),
  group_id    uuid not null references public.pran_not_study_groups(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  message     text check (message is null or char_length(message) <= 300),
  status      text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  decided_by  uuid references auth.users(id) on delete set null,
  decided_at  timestamptz,
  created_at  timestamptz not null default now()
);
create unique index if not exists pran_not_group_requests_pending_idx on public.pran_not_group_requests(group_id, user_id) where status = 'pending';
create index if not exists pran_not_group_requests_user_idx on public.pran_not_group_requests(user_id, created_at desc);

-- ---------------------------------------------------------------------
-- 5. Koneksyon ant etidyan
-- ---------------------------------------------------------------------
create table if not exists public.pran_not_connections (
  requester_id  uuid not null references auth.users(id) on delete cascade,
  addressee_id  uuid not null references auth.users(id) on delete cascade,
  status        text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at    timestamptz not null default now(),
  responded_at  timestamptz,
  primary key (requester_id, addressee_id),
  check (requester_id <> addressee_id)
);
create index if not exists pran_not_connections_addressee_idx on public.pran_not_connections(addressee_id, status);

-- ---------------------------------------------------------------------
-- 6. Mesaj gwoup (chat)
-- ---------------------------------------------------------------------
create table if not exists public.pran_not_group_messages (
  id          uuid primary key default gen_random_uuid(),
  group_id    uuid not null references public.pran_not_study_groups(id) on delete cascade,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind        text not null default 'text' check (kind in ('text', 'file', 'share', 'course', 'system')),
  body        text check (body is null or char_length(body) <= 4000),
  attachment  jsonb check (attachment is null or (jsonb_typeof(attachment) = 'object' and pg_column_size(attachment) < 20000)),
  reply_to    uuid references public.pran_not_group_messages(id) on delete set null,
  edited_at   timestamptz,
  deleted_at  timestamptz,
  created_at  timestamptz not null default now(),
  check (kind <> 'text' or deleted_at is not null or char_length(btrim(coalesce(body, ''))) > 0)
);
alter table public.pran_not_group_messages drop constraint if exists pran_not_group_messages_check;
alter table public.pran_not_group_messages add constraint pran_not_group_messages_check
  check (kind <> 'text' or deleted_at is not null or char_length(btrim(coalesce(body, ''))) > 0);
create index if not exists pran_not_group_messages_group_idx on public.pran_not_group_messages(group_id, created_at desc);
create index if not exists pran_not_group_messages_user_idx on public.pran_not_group_messages(user_id, created_at desc);

create or replace function public.pran_not_group_messages_before()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if not public.pran_not_is_admin() then
      new.user_id := auth.uid();
      new.created_at := now();
      new.edited_at := null;
      new.deleted_at := null;
      if new.kind = 'system' then
        raise exception 'forbidden' using errcode = '42501';
      end if;
      if exists (select 1 from public.pran_not_profiles where id = auth.uid() and is_banned) then
        raise exception 'account_banned' using errcode = '42501';
      end if;
      if (select count(*) from public.pran_not_group_messages
           where user_id = new.user_id and created_at > now() - interval '1 minute') >= 20 then
        raise exception 'message_rate_limit' using errcode = 'P0001';
      end if;
    end if;
    new.body := nullif(btrim(coalesce(new.body, '')), '');
  else
    new.group_id := old.group_id;
    new.user_id := old.user_id;
    new.kind := old.kind;
    new.created_at := old.created_at;
    new.reply_to := old.reply_to;
    if old.deleted_at is not null then
      new.deleted_at := old.deleted_at;
    end if;
    if new.deleted_at is not null then
      new.body := null;
      new.attachment := null;
    elsif new.body is distinct from old.body or new.attachment is distinct from old.attachment then
      if old.user_id <> auth.uid() then
        raise exception 'forbidden' using errcode = '42501';
      end if;
      new.attachment := old.attachment;
      new.edited_at := now();
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_pran_not_group_messages_before on public.pran_not_group_messages;
create trigger trg_pran_not_group_messages_before before insert or update on public.pran_not_group_messages
  for each row execute function public.pran_not_group_messages_before();

create or replace function public.pran_not_group_messages_after()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.pran_not_study_groups set last_message_at = new.created_at where id = new.group_id;
  update public.pran_not_group_members set last_read_at = new.created_at
   where group_id = new.group_id and user_id = new.user_id;
  return null;
end;
$$;
drop trigger if exists trg_pran_not_group_messages_after on public.pran_not_group_messages;
create trigger trg_pran_not_group_messages_after after insert on public.pran_not_group_messages
  for each row execute function public.pran_not_group_messages_after();

-- ---------------------------------------------------------------------
-- 7. Pataje kou (fichye mesaj yo) : tip 'course' nan shared_items
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'pran_not_shared_items_item_type_check') then
    alter table public.pran_not_shared_items drop constraint pran_not_shared_items_item_type_check;
  end if;
  alter table public.pran_not_shared_items add constraint pran_not_shared_items_item_type_check
    check (item_type in ('note', 'deck', 'course'));
end;
$$;

-- ---------------------------------------------------------------------
-- 8. RLS
-- ---------------------------------------------------------------------
alter table public.pran_not_universities enable row level security;
alter table public.pran_not_group_requests enable row level security;
alter table public.pran_not_connections enable row level security;
alter table public.pran_not_group_messages enable row level security;

drop policy if exists "pran_not_universities_select" on public.pran_not_universities;
create policy "pran_not_universities_select" on public.pran_not_universities
  for select to anon, authenticated using (true);
drop policy if exists "pran_not_universities_admin" on public.pran_not_universities;
create policy "pran_not_universities_admin" on public.pran_not_universities
  for all to authenticated using (public.pran_not_is_admin()) with check (public.pran_not_is_admin());

drop policy if exists "pran_not_group_requests_select" on public.pran_not_group_requests;
create policy "pran_not_group_requests_select" on public.pran_not_group_requests
  for select to authenticated
  using (user_id = auth.uid() or public.pran_not_is_group_moderator(group_id));
drop policy if exists "pran_not_group_requests_delete" on public.pran_not_group_requests;
create policy "pran_not_group_requests_delete" on public.pran_not_group_requests
  for delete to authenticated
  using ((user_id = auth.uid() and status = 'pending') or public.pran_not_is_admin());

drop policy if exists "pran_not_connections_select" on public.pran_not_connections;
create policy "pran_not_connections_select" on public.pran_not_connections
  for select to authenticated
  using (requester_id = auth.uid() or addressee_id = auth.uid() or public.pran_not_is_admin());
drop policy if exists "pran_not_connections_delete" on public.pran_not_connections;
create policy "pran_not_connections_delete" on public.pran_not_connections
  for delete to authenticated
  using (requester_id = auth.uid() or addressee_id = auth.uid());

drop policy if exists "pran_not_group_messages_select" on public.pran_not_group_messages;
create policy "pran_not_group_messages_select" on public.pran_not_group_messages
  for select to authenticated
  using (public.pran_not_is_group_member(group_id) or public.pran_not_is_admin());
drop policy if exists "pran_not_group_messages_insert" on public.pran_not_group_messages;
create policy "pran_not_group_messages_insert" on public.pran_not_group_messages
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and kind in ('text', 'file', 'course')
    and public.pran_not_is_group_member(group_id)
  );
drop policy if exists "pran_not_group_messages_update" on public.pran_not_group_messages;
create policy "pran_not_group_messages_update" on public.pran_not_group_messages
  for update to authenticated
  using (user_id = auth.uid() or public.pran_not_is_group_moderator(group_id))
  with check (user_id = auth.uid() or public.pran_not_is_group_moderator(group_id));

grant select on public.pran_not_universities to anon, authenticated;
grant insert, update, delete on public.pran_not_universities to authenticated;
grant select, delete on public.pran_not_group_requests to authenticated;
grant select, delete on public.pran_not_connections to authenticated;
grant select, insert, update on public.pran_not_group_messages to authenticated;
revoke all on public.pran_not_group_requests, public.pran_not_connections, public.pran_not_group_messages from anon;

-- Moderatè (owner/editor) ka modifye gwoup pèsonèl; admin app la jere kominote yo
drop policy if exists "pran_not_groups_update" on public.pran_not_study_groups;
create policy "pran_not_groups_update" on public.pran_not_study_groups
  for update to authenticated
  using ((kind = 'custom' and public.pran_not_is_group_moderator(id)) or public.pran_not_is_admin())
  with check ((kind = 'custom' and public.pran_not_is_group_moderator(id)) or public.pran_not_is_admin());

-- ---------------------------------------------------------------------
-- 9. Fonksyon rezo (RPC)
-- ---------------------------------------------------------------------
create or replace function public.pran_not_notify(p_user uuid, p_title text, p_body text, p_link text)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.pran_not_notifications (user_id, kind, title, body, link)
  values (p_user, 'info', left(p_title, 200), left(p_body, 500), p_link);
$$;

create or replace function public.pran_not_profile_card(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', p.id, 'full_name', p.full_name, 'avatar_url', p.avatar_url, 'level', p.level,
    'faculty_id', p.faculty_id, 'faculty_ht', f.name_ht, 'faculty_fr', f.name_fr, 'faculty_icon', f.icon,
    'university_id', p.university_id, 'university_short', u.short_name,
    'university', coalesce(u.name, nullif(btrim(p.university), '')))
  from public.pran_not_profiles p
  left join public.pran_not_faculties f on f.id = p.faculty_id
  left join public.pran_not_universities u on u.id = p.university_id
  where p.id = p_id;
$$;

create or replace function public.pran_not_network_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  return jsonb_build_object(
    'me', public.pran_not_profile_card(v_me),
    'students', (select count(*) from public.pran_not_profiles where onboarded and not is_banned),
    'faculties', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', f.id, 'name_ht', f.name_ht, 'name_fr', f.name_fr, 'icon', f.icon,
        'students', (select count(*) from public.pran_not_profiles p where p.faculty_id = f.id and p.onboarded and not p.is_banned),
        'group_id', g.id,
        'is_member', exists (select 1 from public.pran_not_group_members gm where gm.group_id = g.id and gm.user_id = v_me)
      ) order by f.position, f.name_ht)
      from public.pran_not_faculties f
      left join public.pran_not_study_groups g on g.community_key = 'fac:' || f.id), '[]'::jsonb),
    'universities', coalesce((
      select jsonb_agg(x order by (x->>'students')::int desc, x->>'short_name')
      from (
        select jsonb_build_object(
          'id', u.id, 'short_name', u.short_name, 'name', u.name, 'city', u.city,
          'students', (select count(*) from public.pran_not_profiles p where p.university_id = u.id and p.onboarded and not p.is_banned),
          'group_id', g.id,
          'is_member', exists (select 1 from public.pran_not_group_members gm where gm.group_id = g.id and gm.user_id = v_me)
        ) as x
        from public.pran_not_universities u
        left join public.pran_not_study_groups g on g.community_key = 'uni:' || u.id
        where u.is_active
      ) s), '[]'::jsonb),
    'incoming_requests', (
      select count(*) from public.pran_not_group_requests r
       where r.status = 'pending' and exists (
         select 1 from public.pran_not_group_members gm
          where gm.group_id = r.group_id and gm.user_id = v_me and gm.role in ('owner', 'editor'))),
    'incoming_connections', (select count(*) from public.pran_not_connections where addressee_id = v_me and status = 'pending')
  );
end;
$$;

create or replace function public.pran_not_my_groups()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(row_to_json(t) order by coalesce(t.last_message_at, t.joined_at) desc)
    from (
      select g.id, g.name, g.description, g.kind, g.join_policy, g.faculty_id, g.university_id, g.color,
             (select replace(g.name, f.name_ht, f.name_fr) from public.pran_not_faculties f where f.id = g.faculty_id and g.kind in ('faculty', 'unifac')) as name_fr,
             g.last_message_at, gm.role, gm.joined_at,
             case when gm.role in ('owner', 'editor') and g.kind = 'custom' then g.invite_code end as invite_code,
             (select count(*) from public.pran_not_group_members x where x.group_id = g.id) as member_count,
             (select count(*) from public.pran_not_group_messages m
               where m.group_id = g.id and m.user_id <> v_me and m.deleted_at is null
                 and m.created_at > coalesce(gm.last_read_at, gm.joined_at)) as unread,
             (select jsonb_build_object('body', left(coalesce(m.body, m.attachment->>'title', m.attachment->>'name', ''), 120),
                                        'kind', m.kind, 'author', p.full_name, 'mine', m.user_id = v_me, 'created_at', m.created_at)
                from public.pran_not_group_messages m
                left join public.pran_not_profiles p on p.id = m.user_id
               where m.group_id = g.id and m.deleted_at is null
               order by m.created_at desc limit 1) as last_message,
             case when g.kind = 'direct' then (
               select public.pran_not_profile_card(o.user_id)
                 from public.pran_not_group_members o
                where o.group_id = g.id and o.user_id <> v_me limit 1) end as peer
        from public.pran_not_group_members gm
        join public.pran_not_study_groups g on g.id = gm.group_id
       where gm.user_id = v_me
    ) t), '[]'::jsonb);
end;
$$;

create or replace function public.pran_not_discover_groups(p_query text default null, p_limit int default 40)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_q text := nullif(btrim(coalesce(p_query, '')), '');
begin
  if v_me is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(row_to_json(t))
    from (
      select g.id, g.name, g.description, g.kind, g.join_policy, g.faculty_id, g.university_id, g.color, g.last_message_at,
             (select replace(g.name, f.name_ht, f.name_fr) from public.pran_not_faculties f where f.id = g.faculty_id and g.kind in ('faculty', 'unifac')) as name_fr,
             (select count(*) from public.pran_not_group_members x where x.group_id = g.id) as member_count,
             exists (select 1 from public.pran_not_group_members x where x.group_id = g.id and x.user_id = v_me) as is_member,
             exists (select 1 from public.pran_not_group_requests r where r.group_id = g.id and r.user_id = v_me and r.status = 'pending') as is_pending,
             public.pran_not_profile_card(g.owner_id) ->> 'full_name' as owner_name
        from public.pran_not_study_groups g
       where g.kind <> 'direct' and g.join_policy in ('open', 'request')
         and (v_q is null or g.name ilike '%' || v_q || '%' or coalesce(g.description, '') ilike '%' || v_q || '%')
       order by (g.kind = 'custom') desc, g.last_message_at desc nulls last, g.created_at desc
       limit least(greatest(coalesce(p_limit, 40), 1), 100)
    ) t), '[]'::jsonb);
end;
$$;

create or replace function public.pran_not_group_detail(p_group uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_g public.pran_not_study_groups;
  v_role text;
begin
  if v_me is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  select * into v_g from public.pran_not_study_groups where id = p_group;
  if v_g.id is null then raise exception 'not_found'; end if;
  select role into v_role from public.pran_not_group_members where group_id = p_group and user_id = v_me;
  if v_role is null and v_g.join_policy = 'invite' and not public.pran_not_is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'id', v_g.id, 'name', v_g.name, 'description', v_g.description, 'kind', v_g.kind,
    'name_fr', (select replace(v_g.name, f.name_ht, f.name_fr) from public.pran_not_faculties f where f.id = v_g.faculty_id and v_g.kind in ('faculty', 'unifac')),
    'join_policy', v_g.join_policy, 'faculty_id', v_g.faculty_id, 'university_id', v_g.university_id,
    'color', v_g.color, 'created_at', v_g.created_at,
    'role', v_role,
    'is_moderator', public.pran_not_is_group_moderator(p_group),
    'is_pending', exists (select 1 from public.pran_not_group_requests r where r.group_id = p_group and r.user_id = v_me and r.status = 'pending'),
    'invite_code', case when public.pran_not_is_group_moderator(p_group) and v_g.kind = 'custom' then v_g.invite_code end,
    'member_count', (select count(*) from public.pran_not_group_members where group_id = p_group),
    'pending_requests', case when public.pran_not_is_group_moderator(p_group)
      then (select count(*) from public.pran_not_group_requests where group_id = p_group and status = 'pending') else 0 end,
    'owner', public.pran_not_profile_card(v_g.owner_id),
    'peer', case when v_g.kind = 'direct' then (
      select public.pran_not_profile_card(o.user_id) from public.pran_not_group_members o
       where o.group_id = p_group and o.user_id <> v_me limit 1) end
  );
end;
$$;

create or replace function public.pran_not_group_member_cards(p_group uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.pran_not_is_group_member(p_group) and not public.pran_not_is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(public.pran_not_profile_card(gm.user_id) || jsonb_build_object('role', gm.role, 'joined_at', gm.joined_at)
                     order by (gm.role = 'owner') desc, (gm.role = 'editor') desc, gm.joined_at)
      from public.pran_not_group_members gm
     where gm.group_id = p_group), '[]'::jsonb);
end;
$$;

create or replace function public.pran_not_request_join(p_group uuid, p_message text default null)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_g public.pran_not_study_groups;
  v_name text;
  v_mod record;
begin
  if v_me is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if exists (select 1 from public.pran_not_profiles where id = v_me and is_banned) then
    raise exception 'account_banned' using errcode = '42501';
  end if;
  select * into v_g from public.pran_not_study_groups where id = p_group;
  if v_g.id is null or v_g.kind = 'direct' or v_g.join_policy = 'invite' then
    raise exception 'not_found';
  end if;
  if exists (select 1 from public.pran_not_group_members where group_id = p_group and user_id = v_me) then
    return 'member';
  end if;
  if v_g.join_policy = 'open' then
    insert into public.pran_not_group_members (group_id, user_id, role) values (p_group, v_me, 'viewer') on conflict do nothing;
    update public.pran_not_group_requests set status = 'accepted', decided_at = now()
     where group_id = p_group and user_id = v_me and status = 'pending';
    return 'joined';
  end if;
  if exists (select 1 from public.pran_not_group_requests where group_id = p_group and user_id = v_me and status = 'pending') then
    return 'pending';
  end if;
  if (select count(*) from public.pran_not_group_requests where user_id = v_me and created_at > now() - interval '1 day') >= 30 then
    raise exception 'request_rate_limit' using errcode = 'P0001';
  end if;
  insert into public.pran_not_group_requests (group_id, user_id, message)
  values (p_group, v_me, nullif(left(btrim(coalesce(p_message, '')), 300), ''));
  select full_name into v_name from public.pran_not_profiles where id = v_me;
  for v_mod in select user_id from public.pran_not_group_members where group_id = p_group and role in ('owner', 'editor') loop
    perform public.pran_not_notify(v_mod.user_id, coalesce(v_name, 'Yon etidyan') || ' vle antre nan « ' || v_g.name || ' »',
      nullif(btrim(coalesce(p_message, '')), ''), 'pages/group.html?id=' || p_group || '#requests');
  end loop;
  return 'pending';
end;
$$;

create or replace function public.pran_not_group_requests_list(p_group uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.pran_not_is_group_moderator(p_group) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'message', r.message, 'created_at', r.created_at,
                                        'group_id', r.group_id, 'profile', public.pran_not_profile_card(r.user_id))
                     order by r.created_at)
      from public.pran_not_group_requests r
     where r.group_id = p_group and r.status = 'pending'), '[]'::jsonb);
end;
$$;

create or replace function public.pran_not_my_incoming_requests()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'message', r.message, 'created_at', r.created_at,
                                               'group_id', g.id, 'group_name', g.name,
                                               'profile', public.pran_not_profile_card(r.user_id))
                            order by r.created_at desc), '[]'::jsonb)
    from public.pran_not_group_requests r
    join public.pran_not_study_groups g on g.id = r.group_id
   where r.status = 'pending'
     and exists (select 1 from public.pran_not_group_members gm
                  where gm.group_id = r.group_id and gm.user_id = auth.uid() and gm.role in ('owner', 'editor'));
$$;

create or replace function public.pran_not_decide_join_request(p_request uuid, p_accept boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.pran_not_group_requests;
  v_name text;
begin
  select * into v_r from public.pran_not_group_requests where id = p_request and status = 'pending';
  if v_r.id is null then raise exception 'not_found'; end if;
  if not public.pran_not_is_group_moderator(v_r.group_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.pran_not_group_requests
     set status = case when p_accept then 'accepted' else 'declined' end, decided_by = auth.uid(), decided_at = now()
   where id = p_request;
  select name into v_name from public.pran_not_study_groups where id = v_r.group_id;
  if p_accept then
    insert into public.pran_not_group_members (group_id, user_id, role) values (v_r.group_id, v_r.user_id, 'viewer') on conflict do nothing;
    perform public.pran_not_notify(v_r.user_id, 'Ou antre nan « ' || v_name || ' »', 'Demann ou an aksepte.', 'pages/group.html?id=' || v_r.group_id);
  else
    perform public.pran_not_notify(v_r.user_id, 'Demann ou pou « ' || v_name || ' » pa aksepte', null, 'pages/network.html');
  end if;
end;
$$;

create or replace function public.pran_not_student_directory(
  p_query text default null, p_faculty text default null, p_university text default null,
  p_limit int default 30, p_offset int default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_q text := nullif(btrim(coalesce(p_query, '')), '');
begin
  if v_me is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(public.pran_not_profile_card(t.id) || jsonb_build_object('connection', t.connection))
    from (
      select p.id,
             case
               when c1.status = 'accepted' or c2.status = 'accepted' then 'connected'
               when c1.status = 'pending' then 'pending_out'
               when c2.status = 'pending' then 'pending_in'
               else 'none'
             end as connection,
             (p.faculty_id is not distinct from me.faculty_id)::int + (p.university_id is not distinct from me.university_id)::int as affinity
        from public.pran_not_profiles p
        cross join (select faculty_id, university_id from public.pran_not_profiles where id = v_me) me
        left join public.pran_not_connections c1 on c1.requester_id = v_me and c1.addressee_id = p.id
        left join public.pran_not_connections c2 on c2.requester_id = p.id and c2.addressee_id = v_me
       where p.id <> v_me and p.onboarded and not p.is_banned and p.network_visible
         and (p_faculty is null or p.faculty_id = p_faculty)
         and (p_university is null or p.university_id = p_university)
         and (v_q is null or p.full_name ilike '%' || v_q || '%' or coalesce(p.university, '') ilike '%' || v_q || '%')
       order by affinity desc, p.last_seen_at desc nulls last, p.created_at desc
       limit least(greatest(coalesce(p_limit, 30), 1), 60)
       offset greatest(coalesce(p_offset, 0), 0)
    ) t), '[]'::jsonb);
end;
$$;

create or replace function public.pran_not_send_connection(p_user uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_name text;
begin
  if v_me is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if p_user = v_me then raise exception 'invalid'; end if;
  if exists (select 1 from public.pran_not_profiles where id = v_me and is_banned) then
    raise exception 'account_banned' using errcode = '42501';
  end if;
  if not exists (select 1 from public.pran_not_profiles where id = p_user and onboarded and not is_banned) then
    raise exception 'not_found';
  end if;
  if exists (select 1 from public.pran_not_connections where requester_id = p_user and addressee_id = v_me and status = 'pending') then
    update public.pran_not_connections set status = 'accepted', responded_at = now()
     where requester_id = p_user and addressee_id = v_me;
    return 'connected';
  end if;
  if exists (select 1 from public.pran_not_connections
              where status = 'accepted' and ((requester_id = v_me and addressee_id = p_user) or (requester_id = p_user and addressee_id = v_me))) then
    return 'connected';
  end if;
  if (select count(*) from public.pran_not_connections where requester_id = v_me and created_at > now() - interval '1 day') >= 50 then
    raise exception 'request_rate_limit' using errcode = 'P0001';
  end if;
  insert into public.pran_not_connections (requester_id, addressee_id) values (v_me, p_user)
  on conflict (requester_id, addressee_id) do update set status = 'pending', created_at = now(), responded_at = null
    where public.pran_not_connections.status = 'declined' and public.pran_not_connections.responded_at < now() - interval '7 days';
  if not found then
    return 'pending_out';
  end if;
  select full_name into v_name from public.pran_not_profiles where id = v_me;
  perform public.pran_not_notify(p_user, coalesce(v_name, 'Yon etidyan') || ' vle konekte avè w', null, 'pages/network.html#requests');
  return 'pending_out';
end;
$$;

create or replace function public.pran_not_respond_connection(p_user uuid, p_accept boolean)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_name text;
begin
  update public.pran_not_connections
     set status = case when p_accept then 'accepted' else 'declined' end, responded_at = now()
   where requester_id = p_user and addressee_id = v_me and status = 'pending';
  if not found then raise exception 'not_found'; end if;
  if p_accept then
    select full_name into v_name from public.pran_not_profiles where id = v_me;
    perform public.pran_not_notify(p_user, coalesce(v_name, 'Yon etidyan') || ' aksepte koneksyon ou', null, 'pages/network.html#people');
    return 'connected';
  end if;
  return 'none';
end;
$$;

create or replace function public.pran_not_my_connections()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'connected', coalesce((select jsonb_agg(public.pran_not_profile_card(case when c.requester_id = auth.uid() then c.addressee_id else c.requester_id end)
                                            order by c.responded_at desc nulls last)
                             from public.pran_not_connections c
                            where c.status = 'accepted' and (c.requester_id = auth.uid() or c.addressee_id = auth.uid())), '[]'::jsonb),
    'incoming', coalesce((select jsonb_agg(public.pran_not_profile_card(c.requester_id) || jsonb_build_object('created_at', c.created_at)
                                           order by c.created_at desc)
                            from public.pran_not_connections c
                           where c.status = 'pending' and c.addressee_id = auth.uid()), '[]'::jsonb),
    'outgoing', coalesce((select jsonb_agg(public.pran_not_profile_card(c.addressee_id) order by c.created_at desc)
                            from public.pran_not_connections c
                           where c.status = 'pending' and c.requester_id = auth.uid()), '[]'::jsonb)
  );
$$;

create or replace function public.pran_not_open_direct(p_user uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_key text;
  v_id uuid;
begin
  if v_me is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if not exists (select 1 from public.pran_not_connections
                  where status = 'accepted' and ((requester_id = v_me and addressee_id = p_user) or (requester_id = p_user and addressee_id = v_me))) then
    raise exception 'not_connected' using errcode = '42501';
  end if;
  v_key := 'dm:' || least(v_me::text, p_user::text) || ':' || greatest(v_me::text, p_user::text);
  select id into v_id from public.pran_not_study_groups where community_key = v_key;
  if v_id is null then
    insert into public.pran_not_study_groups (owner_id, name, kind, join_policy, community_key)
    values (null, 'DM', 'direct', 'invite', v_key)
    on conflict (community_key) where community_key is not null do nothing
    returning id into v_id;
    if v_id is null then select id into v_id from public.pran_not_study_groups where community_key = v_key; end if;
  end if;
  insert into public.pran_not_group_members (group_id, user_id, role) values (v_id, v_me, 'editor'), (v_id, p_user, 'editor')
  on conflict do nothing;
  return v_id;
end;
$$;

create or replace function public.pran_not_mark_group_read(p_group uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.pran_not_group_members set last_read_at = now() where group_id = p_group and user_id = auth.uid();
$$;

create or replace function public.pran_not_share_to_group(
  p_group uuid, p_type text, p_item uuid, p_permission text default 'copy', p_comment text default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_title text;
  v_shared uuid;
  v_msg uuid;
begin
  if not public.pran_not_is_group_member(p_group) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_permission not in ('view', 'copy') then p_permission := 'view'; end if;
  if p_type = 'note' then
    select title into v_title from public.pran_not_notes where id = p_item and user_id = v_me;
  elsif p_type = 'deck' then
    select title into v_title from public.pran_not_flashcard_decks where id = p_item and user_id = v_me;
  else
    raise exception 'invalid_type';
  end if;
  if v_title is null then raise exception 'not_found'; end if;

  insert into public.pran_not_shared_items (group_id, shared_by, item_type, item_id, permission)
  values (p_group, v_me, p_type, p_item, p_permission)
  on conflict (group_id, item_type, item_id) do update set permission = excluded.permission
  returning id into v_shared;

  insert into public.pran_not_group_messages (group_id, user_id, kind, body, attachment)
  values (p_group, v_me, 'share', nullif(left(btrim(coalesce(p_comment, '')), 4000), ''),
          jsonb_build_object('shared_id', v_shared, 'type', p_type, 'item_id', p_item, 'title', v_title, 'permission', p_permission))
  returning id into v_msg;
  return v_msg;
end;
$$;

-- Admin : rasanble non inivèsite ki pa matche
create or replace function public.pran_not_admin_unmatched_universities()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.pran_not_is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('raw', raw, 'count', n) order by n desc, raw)
      from (
        select min(btrim(university)) as raw, count(*) as n
          from public.pran_not_profiles
         where university_id is null and public.pran_not_norm_key(university) <> ''
         group by public.pran_not_norm_key(university)
      ) s), '[]'::jsonb);
end;
$$;

create or replace function public.pran_not_admin_assign_university(p_raw text, p_university text)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_norm text := public.pran_not_norm_key(p_raw);
  v_count int;
begin
  if not public.pran_not_is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if v_norm = '' or not exists (select 1 from public.pran_not_universities where id = p_university) then
    raise exception 'invalid';
  end if;
  update public.pran_not_universities
     set aliases = (select array_agg(distinct a) from unnest(aliases || v_norm) a), updated_at = now()
   where id = p_university;
  update public.pran_not_profiles set university_id = p_university
   where university_id is null and public.pran_not_norm_key(university) = v_norm;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------
-- 10. Fichye pataje nan gwoup (bucket prive, chemen <group_id>/<user_id>/...)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pran-not-group-files', 'pran-not-group-files', false, 15728640,
        array['image/jpeg','image/png','image/webp','application/pdf','text/plain',
              'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
              'application/vnd.ms-powerpoint','application/vnd.openxmlformats-officedocument.presentationml.presentation',
              'audio/webm','audio/ogg','audio/mp4','audio/mpeg'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.pran_not_group_from_path(object_name text)
returns uuid
language plpgsql
immutable
as $$
begin
  return ((storage.foldername(object_name))[1])::uuid;
exception when others then
  return null;
end;
$$;

drop policy if exists "pran-not-group-files_select" on storage.objects;
create policy "pran-not-group-files_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'pran-not-group-files'
         and (public.pran_not_is_group_member(public.pran_not_group_from_path(name)) or public.pran_not_is_admin()));
drop policy if exists "pran-not-group-files_insert" on storage.objects;
create policy "pran-not-group-files_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'pran-not-group-files'
              and (storage.foldername(name))[2] = auth.uid()::text
              and public.pran_not_is_group_member(public.pran_not_group_from_path(name)));
drop policy if exists "pran-not-group-files_delete" on storage.objects;
create policy "pran-not-group-files_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'pran-not-group-files'
         and ((storage.foldername(name))[2] = auth.uid()::text or public.pran_not_is_admin()
              or exists (select 1 from public.pran_not_study_groups g
                          where g.id = public.pran_not_group_from_path(name) and g.owner_id = auth.uid())));

-- ---------------------------------------------------------------------
-- 11. Dwa egzekisyon
-- ---------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'pran_not_match_university(text)', 'pran_not_is_group_moderator(uuid)',
    'pran_not_network_overview()', 'pran_not_my_groups()',
    'pran_not_discover_groups(text, int)', 'pran_not_group_detail(uuid)', 'pran_not_group_member_cards(uuid)',
    'pran_not_request_join(uuid, text)', 'pran_not_group_requests_list(uuid)', 'pran_not_my_incoming_requests()',
    'pran_not_decide_join_request(uuid, boolean)', 'pran_not_student_directory(text, text, text, int, int)',
    'pran_not_send_connection(uuid)', 'pran_not_respond_connection(uuid, boolean)', 'pran_not_my_connections()',
    'pran_not_open_direct(uuid)', 'pran_not_mark_group_read(uuid)',
    'pran_not_share_to_group(uuid, text, uuid, text, text)',
    'pran_not_admin_unmatched_universities()', 'pran_not_admin_assign_university(text, text)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array[
    'pran_not_profile_card(uuid)', 'pran_not_notify(uuid, text, text, text)', 'pran_not_ensure_community(text, text, text)',
    'pran_not_sync_user_communities(uuid, text, text, text, text)', 'pran_not_after_group_created()',
    'pran_not_groups_guard()', 'pran_not_profiles_university_before()', 'pran_not_profiles_communities_after()',
    'pran_not_group_messages_before()', 'pran_not_group_messages_after()'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- 12. Realtime pou chat la
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'pran_not_group_messages') then
    alter publication supabase_realtime add table public.pran_not_group_messages;
  end if;
end;
$$;

-- Kanal prive "group:<id>" (prezans + moun k ap ekri) : manm sèlman
create or replace function public.pran_not_try_uuid(p text)
returns uuid
language plpgsql
immutable
as $$
begin
  return p::uuid;
exception when others then
  return null;
end;
$$;

do $$
begin
  if to_regclass('realtime.messages') is not null then
    execute 'drop policy if exists "pran_not_group_realtime_select" on realtime.messages';
    execute $p$create policy "pran_not_group_realtime_select" on realtime.messages
      for select to authenticated
      using (realtime.topic() like 'group:%'
             and public.pran_not_is_group_member(public.pran_not_try_uuid(split_part(realtime.topic(), ':', 2))))$p$;
    execute 'drop policy if exists "pran_not_group_realtime_insert" on realtime.messages';
    execute $p$create policy "pran_not_group_realtime_insert" on realtime.messages
      for insert to authenticated
      with check (realtime.topic() like 'group:%'
                  and public.pran_not_is_group_member(public.pran_not_try_uuid(split_part(realtime.topic(), ':', 2))))$p$;
  end if;
exception when others then
  raise notice 'Realtime authorization policies skipped: %', sqlerrm;
end;
$$;

-- Kòd envitasyon : sèlman pou gwoup pèsonèl (pa DM, pa kominote)
create or replace function public.pran_not_join_group(p_code text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_group uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select id into v_group from public.pran_not_study_groups
   where invite_code = upper(trim(p_code)) and kind = 'custom';
  if v_group is null then
    raise exception 'invalid_code';
  end if;
  insert into public.pran_not_group_members (group_id, user_id, role) values (v_group, auth.uid(), 'viewer')
  on conflict do nothing;
  return v_group;
end;
$$;

-- ---------------------------------------------------------------------
-- 13. Backfill : inivèsite + kominote pou etidyan ki deja la
-- ---------------------------------------------------------------------
update public.pran_not_profiles
   set university_id = public.pran_not_match_university(university)
 where university_id is null and public.pran_not_norm_key(university) <> '';

do $$
declare
  r record;
begin
  for r in select id, faculty_id, university_id from public.pran_not_profiles where onboarded loop
    perform public.pran_not_sync_user_communities(r.id, null, null, r.faculty_id, r.university_id);
  end loop;
end;
$$;
