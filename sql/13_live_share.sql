-- =====================================================================
-- PRAN NÒT - 13_live_share.sql
-- Pataje kou an dirèk nan Rezo a :
--   * sesyon an dirèk (pran_not_live_sessions) pataje ak gwoup / etidyan konekte
--   * odyo an dirèk WebRTC (siyalizasyon sou Realtime, kanal prive "live:<id>")
--     limite a 5 moun k ap koute an menm tan
--   * transkripsyon an dirèk + anrejistreman pa segman pou moun ki pa t la
-- Mande 12_network.sql. Migrasyon idempotente : ou ka egzekite l plizyè fwa.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Tab yo
-- ---------------------------------------------------------------------
create table if not exists public.pran_not_live_sessions (
  id             uuid primary key default gen_random_uuid(),
  host_id        uuid not null references auth.users(id) on delete cascade,
  title          text not null check (char_length(btrim(title)) between 1 and 160),
  course_name    text check (course_name is null or char_length(course_name) <= 160),
  note_id        uuid references public.pran_not_notes(id) on delete set null,
  status         text not null default 'live' check (status in ('live', 'ended')),
  max_listeners  int not null default 5 check (max_listeners between 1 and 5),
  transcript     text not null default '' check (char_length(transcript) <= 400000),
  started_at     timestamptz not null default now(),
  ended_at       timestamptz,
  host_seen_at   timestamptz not null default now()
);
create index if not exists pran_not_live_sessions_host_idx on public.pran_not_live_sessions(host_id, started_at desc);

create table if not exists public.pran_not_live_audiences (
  session_id  uuid not null references public.pran_not_live_sessions(id) on delete cascade,
  group_id    uuid not null references public.pran_not_study_groups(id) on delete cascade,
  primary key (session_id, group_id)
);
create index if not exists pran_not_live_audiences_group_idx on public.pran_not_live_audiences(group_id);

create table if not exists public.pran_not_live_segments (
  session_id    uuid not null references public.pran_not_live_sessions(id) on delete cascade,
  idx           int not null check (idx between 0 and 2000),
  storage_path  text,
  mime          text,
  duration_sec  int check (duration_sec is null or duration_sec between 0 and 600),
  transcript    text check (transcript is null or char_length(transcript) <= 20000),
  created_at    timestamptz not null default now(),
  primary key (session_id, idx)
);

create table if not exists public.pran_not_live_listeners (
  session_id  uuid not null references public.pran_not_live_sessions(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  joined_at   timestamptz not null default now(),
  last_seen   timestamptz not null default now(),
  left_at     timestamptz,
  primary key (session_id, user_id)
);

-- Mesaj "kou an dirèk" nan chat gwoup yo
alter table public.pran_not_group_messages drop constraint if exists pran_not_group_messages_kind_check;
alter table public.pran_not_group_messages add constraint pran_not_group_messages_kind_check
  check (kind in ('text', 'file', 'share', 'course', 'system', 'live'));

create or replace function public.pran_not_group_messages_live_guard()
returns trigger
language plpgsql
as $$
begin
  if new.kind = 'live' and coalesce(current_setting('pran_not.live_post', true), '') <> '1' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_pran_not_group_messages_live_guard on public.pran_not_group_messages;
create trigger trg_pran_not_group_messages_live_guard before insert on public.pran_not_group_messages
  for each row execute function public.pran_not_group_messages_live_guard();

-- ---------------------------------------------------------------------
-- 2. Aksè
-- ---------------------------------------------------------------------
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

create or replace function public.pran_not_can_access_live(p_session uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
    and not exists (select 1 from public.pran_not_profiles where id = auth.uid() and is_banned)
    and (
    exists (select 1 from public.pran_not_live_sessions s where s.id = p_session and s.host_id = auth.uid())
    or exists (select 1 from public.pran_not_live_audiences a
                 join public.pran_not_group_members gm on gm.group_id = a.group_id
                where a.session_id = p_session and gm.user_id = auth.uid())
  );
$$;

create or replace function public.pran_not_live_is_on(s public.pran_not_live_sessions)
returns boolean
language sql
stable
as $$
  select s.status = 'live' and s.host_seen_at > now() - interval '3 minutes';
$$;

alter table public.pran_not_live_sessions  enable row level security;
alter table public.pran_not_live_audiences enable row level security;
alter table public.pran_not_live_segments  enable row level security;
alter table public.pran_not_live_listeners enable row level security;

drop policy if exists "pran_not_live_sessions_select" on public.pran_not_live_sessions;
create policy "pran_not_live_sessions_select" on public.pran_not_live_sessions
  for select to authenticated using (public.pran_not_can_access_live(id));
drop policy if exists "pran_not_live_audiences_select" on public.pran_not_live_audiences;
create policy "pran_not_live_audiences_select" on public.pran_not_live_audiences
  for select to authenticated using (public.pran_not_can_access_live(session_id));
drop policy if exists "pran_not_live_segments_select" on public.pran_not_live_segments;
create policy "pran_not_live_segments_select" on public.pran_not_live_segments
  for select to authenticated using (public.pran_not_can_access_live(session_id));
drop policy if exists "pran_not_live_listeners_select" on public.pran_not_live_listeners;
create policy "pran_not_live_listeners_select" on public.pran_not_live_listeners
  for select to authenticated using (public.pran_not_can_access_live(session_id));
-- Tout ekriti yo pase pa RPC security definer anba yo.

-- ---------------------------------------------------------------------
-- 3. RPC
-- ---------------------------------------------------------------------
create or replace function public.pran_not_live_start(
  p_title text,
  p_course text default null,
  p_groups uuid[] default '{}',
  p_users uuid[] default '{}'
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_id uuid;
  v_g uuid;
  v_u uuid;
  v_name text;
  v_title text := left(btrim(coalesce(p_title, '')), 160);
  v_targets uuid[] := '{}';
begin
  if v_me is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if exists (select 1 from public.pran_not_profiles where id = v_me and is_banned) then
    raise exception 'account_banned' using errcode = '42501';
  end if;
  if v_title = '' then raise exception 'invalid_title' using errcode = '22023'; end if;
  if coalesce(array_length(p_groups, 1), 0) + coalesce(array_length(p_users, 1), 0) = 0 then
    raise exception 'no_audience' using errcode = '22023';
  end if;
  if coalesce(array_length(p_groups, 1), 0) + coalesce(array_length(p_users, 1), 0) > 12 then
    raise exception 'too_many_targets' using errcode = '22023';
  end if;
  if (select count(*) from public.pran_not_live_sessions where host_id = v_me and started_at > now() - interval '1 day') >= 12 then
    raise exception 'live_rate_limit' using errcode = 'P0001';
  end if;

  foreach v_g in array coalesce(p_groups, '{}') loop
    if not exists (select 1 from public.pran_not_group_members where group_id = v_g and user_id = v_me) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    v_targets := array_append(v_targets, v_g);
  end loop;
  foreach v_u in array coalesce(p_users, '{}') loop
    v_targets := array_append(v_targets, public.pran_not_open_direct(v_u));
  end loop;

  -- Fèmen ansyen sesyon an dirèk mwen yo
  update public.pran_not_live_sessions set status = 'ended', ended_at = coalesce(ended_at, now())
   where host_id = v_me and status = 'live';

  insert into public.pran_not_live_sessions (host_id, title, course_name)
  values (v_me, v_title, nullif(left(btrim(coalesce(p_course, '')), 160), ''))
  returning id into v_id;

  insert into public.pran_not_live_audiences (session_id, group_id)
  select distinct v_id, x from unnest(v_targets) x
  on conflict do nothing;

  select coalesce(full_name, 'Yon etidyan') into v_name from public.pran_not_profiles where id = v_me;

  perform set_config('pran_not.live_post', '1', true);
  insert into public.pran_not_group_messages (group_id, user_id, kind, body, attachment)
  select a.group_id, v_me, 'live', null, jsonb_build_object('session_id', v_id, 'title', v_title, 'course', p_course)
    from public.pran_not_live_audiences a where a.session_id = v_id;
  perform set_config('pran_not.live_post', '', true);
  update public.pran_not_study_groups g set last_message_at = now()
   where g.id in (select group_id from public.pran_not_live_audiences where session_id = v_id);

  -- Notifikasyon pou chak manm (san doublon, san mwen menm)
  perform public.pran_not_notify(m.user_id, v_name || ' ap pataje yon kou an dirèk',
                                 '« ' || v_title || ' » — koute l oswa li transkripsyon an.',
                                 'pages/live-listen.html?s=' || v_id)
     from (select distinct gm.user_id
             from public.pran_not_live_audiences a
             join public.pran_not_group_members gm on gm.group_id = a.group_id
            where a.session_id = v_id and gm.user_id <> v_me
            limit 500) m;

  return v_id;
end;
$$;

create or replace function public.pran_not_live_append(
  p_session uuid,
  p_idx int,
  p_text text default null,
  p_path text default null,
  p_mime text default null,
  p_duration int default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s public.pran_not_live_sessions;
  v_text text := nullif(btrim(left(coalesce(p_text, ''), 20000)), '');
  v_old text;
begin
  select * into v_s from public.pran_not_live_sessions where id = p_session for update;
  if v_s.id is null or v_s.host_id <> auth.uid() then raise exception 'forbidden' using errcode = '42501'; end if;
  if v_s.status = 'ended' and v_s.ended_at < now() - interval '2 hours' then raise exception 'live_ended' using errcode = 'P0001'; end if;
  if p_path is not null and p_path not like p_session::text || '/%' then raise exception 'invalid_path' using errcode = '22023'; end if;

  select transcript into v_old from public.pran_not_live_segments where session_id = p_session and idx = p_idx;
  insert into public.pran_not_live_segments (session_id, idx, storage_path, mime, duration_sec, transcript)
  values (p_session, p_idx, p_path, left(p_mime, 60), p_duration, v_text)
  on conflict (session_id, idx) do update
    set storage_path = coalesce(excluded.storage_path, pran_not_live_segments.storage_path),
        mime = coalesce(excluded.mime, pran_not_live_segments.mime),
        duration_sec = coalesce(excluded.duration_sec, pran_not_live_segments.duration_sec),
        transcript = coalesce(excluded.transcript, pran_not_live_segments.transcript);

  update public.pran_not_live_sessions
     set host_seen_at = now(),
         transcript = case when v_text is not null and v_old is null
                           then left(transcript || case when transcript = '' then '' else E'\n\n' end || v_text, 400000)
                           else transcript end
   where id = p_session;
end;
$$;

create or replace function public.pran_not_live_heartbeat(p_session uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.pran_not_live_sessions set host_seen_at = now()
   where id = p_session and host_id = auth.uid() and status = 'live';
$$;

create or replace function public.pran_not_live_end(p_session uuid, p_note uuid default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s public.pran_not_live_sessions;
  v_g uuid;
begin
  select * into v_s from public.pran_not_live_sessions where id = p_session;
  if v_s.id is null or v_s.host_id <> auth.uid() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_note is not null and not exists (select 1 from public.pran_not_notes where id = p_note and user_id = auth.uid()) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  update public.pran_not_live_sessions
     set status = 'ended', ended_at = coalesce(ended_at, now()), note_id = coalesce(p_note, note_id)
   where id = p_session;
  update public.pran_not_live_listeners set left_at = coalesce(left_at, now()) where session_id = p_session;

  if p_note is not null and v_s.note_id is distinct from p_note then
    for v_g in select a.group_id from public.pran_not_live_audiences a
                 join public.pran_not_group_members gm on gm.group_id = a.group_id and gm.user_id = auth.uid()
                where a.session_id = p_session loop
      begin
        perform public.pran_not_share_to_group(v_g, 'note', p_note, 'copy', null);
      exception when others then
        raise notice 'live note share skipped for %: %', v_g, sqlerrm;
      end;
    end loop;
  end if;
end;
$$;

create or replace function public.pran_not_live_join(p_session uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_s public.pran_not_live_sessions;
  v_count int;
begin
  if not public.pran_not_can_access_live(p_session) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into v_s from public.pran_not_live_sessions where id = p_session;
  if v_s.host_id = v_me then return jsonb_build_object('ok', true, 'host', true); end if;
  if not public.pran_not_live_is_on(v_s) then return jsonb_build_object('ok', false, 'reason', 'ended'); end if;
  if exists (select 1 from public.pran_not_profiles where id = v_me and is_banned) then
    raise exception 'account_banned' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtext('pran_not_live:' || p_session::text));
  select count(*) into v_count from public.pran_not_live_listeners
   where session_id = p_session and user_id <> v_me and left_at is null and last_seen > now() - interval '45 seconds';
  if v_count >= v_s.max_listeners then
    return jsonb_build_object('ok', false, 'reason', 'full', 'listeners', v_count, 'max', v_s.max_listeners);
  end if;

  insert into public.pran_not_live_listeners (session_id, user_id) values (p_session, v_me)
  on conflict (session_id, user_id) do update set last_seen = now(), left_at = null;
  return jsonb_build_object('ok', true, 'listeners', v_count + 1, 'max', v_s.max_listeners);
end;
$$;

create or replace function public.pran_not_live_leave(p_session uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.pran_not_live_listeners set left_at = now() where session_id = p_session and user_id = auth.uid();
$$;

create or replace function public.pran_not_live_detail(p_session uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_s public.pran_not_live_sessions;
begin
  if not public.pran_not_can_access_live(p_session) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into v_s from public.pran_not_live_sessions where id = p_session;
  return jsonb_build_object(
    'id', v_s.id, 'title', v_s.title, 'course_name', v_s.course_name,
    'status', case when public.pran_not_live_is_on(v_s) then 'live' else 'ended' end,
    'started_at', v_s.started_at, 'ended_at', v_s.ended_at, 'max_listeners', v_s.max_listeners,
    'transcript', v_s.transcript, 'note_id', v_s.note_id,
    'is_host', v_s.host_id = auth.uid(),
    'host', public.pran_not_profile_card(v_s.host_id),
    'listeners', (select count(*) from public.pran_not_live_listeners l
                   where l.session_id = v_s.id and l.left_at is null and l.last_seen > now() - interval '45 seconds'),
    'groups', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'kind', g.kind))
                          from public.pran_not_live_audiences a join public.pran_not_study_groups g on g.id = a.group_id
                         where a.session_id = v_s.id and public.pran_not_is_group_member(g.id)), '[]'::jsonb),
    'segments', coalesce((select jsonb_agg(jsonb_build_object('idx', sg.idx, 'path', sg.storage_path, 'mime', sg.mime,
                                                              'duration', sg.duration_sec, 'transcript', sg.transcript,
                                                              'created_at', sg.created_at) order by sg.idx)
                            from public.pran_not_live_segments sg where sg.session_id = v_s.id), '[]'::jsonb)
  );
end;
$$;

create or replace function public.pran_not_live_shared_with_me(p_limit int default 30)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(x order by (x->>'status') = 'live' desc, x->>'started_at' desc), '[]'::jsonb)
  from (
    select jsonb_build_object(
             'id', s.id, 'title', s.title, 'course_name', s.course_name,
             'status', case when public.pran_not_live_is_on(s) then 'live' else 'ended' end,
             'started_at', s.started_at, 'ended_at', s.ended_at, 'is_host', s.host_id = auth.uid(),
             'host', public.pran_not_profile_card(s.host_id),
             'segments', (select count(*) from public.pran_not_live_segments sg where sg.session_id = s.id)
           ) as x
      from public.pran_not_live_sessions s
     where s.started_at > now() - interval '120 days'
       and (s.host_id = auth.uid()
            or exists (select 1 from public.pran_not_live_audiences a
                         join public.pran_not_group_members gm on gm.group_id = a.group_id
                        where a.session_id = s.id and gm.user_id = auth.uid()))
     order by s.started_at desc
     limit least(greatest(coalesce(p_limit, 30), 1), 100)
  ) t;
$$;

-- ---------------------------------------------------------------------
-- 4. Anrejistreman : bucket prive "<session_id>/<idx>.<ext>"
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pran-not-live-audio', 'pran-not-live-audio', false, 10485760,
        array['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/aac', 'audio/wav'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "pran-not-live-audio_select" on storage.objects;
create policy "pran-not-live-audio_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'pran-not-live-audio'
         and public.pran_not_can_access_live(public.pran_not_try_uuid((storage.foldername(name))[1])));
drop policy if exists "pran-not-live-audio_insert" on storage.objects;
create policy "pran-not-live-audio_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'pran-not-live-audio'
              and exists (select 1 from public.pran_not_live_sessions s
                           where s.id = public.pran_not_try_uuid((storage.foldername(name))[1])
                             and s.host_id = auth.uid()));
drop policy if exists "pran-not-live-audio_delete" on storage.objects;
create policy "pran-not-live-audio_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'pran-not-live-audio'
         and exists (select 1 from public.pran_not_live_sessions s
                      where s.id = public.pran_not_try_uuid((storage.foldername(name))[1])
                        and s.host_id = auth.uid()));

-- ---------------------------------------------------------------------
-- 5. Realtime : kanal prive "live:<session_id>" pou siyalizasyon WebRTC
--    (Realtime Authorization ; sote si pwojè a pa genyen l)
-- ---------------------------------------------------------------------
do $$
begin
  if to_regclass('realtime.messages') is not null then
    execute 'drop policy if exists "pran_not_live_realtime_select" on realtime.messages';
    execute $p$create policy "pran_not_live_realtime_select" on realtime.messages
      for select to authenticated
      using (realtime.topic() like 'live:%'
             and public.pran_not_can_access_live(public.pran_not_try_uuid(split_part(realtime.topic(), ':', 2))))$p$;
    execute 'drop policy if exists "pran_not_live_realtime_insert" on realtime.messages';
    execute $p$create policy "pran_not_live_realtime_insert" on realtime.messages
      for insert to authenticated
      with check (realtime.topic() like 'live:%'
                  and public.pran_not_can_access_live(public.pran_not_try_uuid(split_part(realtime.topic(), ':', 2))))$p$;
  end if;
exception when others then
  raise notice 'Realtime authorization policies skipped: %', sqlerrm;
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Dwa egzekisyon
-- ---------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'pran_not_can_access_live(uuid)', 'pran_not_live_start(text,text,uuid[],uuid[])',
    'pran_not_live_append(uuid,int,text,text,text,int)', 'pran_not_live_heartbeat(uuid)',
    'pran_not_live_end(uuid,uuid)', 'pran_not_live_join(uuid)', 'pran_not_live_leave(uuid)',
    'pran_not_live_detail(uuid)', 'pran_not_live_shared_with_me(int)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;
