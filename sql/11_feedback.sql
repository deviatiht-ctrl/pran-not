-- =====================================================================
-- PRAN NÒT - 11_feedback.sql
-- Avis (étoiles) et doléances des étudiants sur l'application.
-- Les étudiants créent et consultent leurs propres envois ; l'admin
-- modère, répond et publie les avis sur la page d'accueil.
-- Idempotent : peut être ré-exécuté. À exécuter après 01 → 10.
-- =====================================================================

create table if not exists public.pran_not_feedback (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind            text not null default 'review' check (kind in ('review', 'complaint')),
  rating          smallint check (rating between 1 and 5),
  category        text not null default 'general'
                  check (category in ('general', 'notes', 'ai', 'flashcards', 'performance', 'design', 'bug', 'other')),
  message         text not null check (char_length(btrim(message)) between 5 and 2000),
  status          text not null default 'new' check (status in ('new', 'read', 'resolved')),
  is_published    boolean not null default false,
  published_at    timestamptz,
  admin_reply     text check (admin_reply is null or char_length(admin_reply) <= 2000),
  replied_at      timestamptz,
  author_name     text,
  author_faculty  text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint pran_not_feedback_review_rating check (kind <> 'review' or rating is not null),
  constraint pran_not_feedback_publish_review check (not is_published or kind = 'review')
);

create index if not exists pran_not_feedback_user_idx on public.pran_not_feedback (user_id, created_at desc);
create index if not exists pran_not_feedback_created_idx on public.pran_not_feedback (created_at desc);
create index if not exists pran_not_feedback_published_idx on public.pran_not_feedback (published_at desc) where is_published;

drop trigger if exists trg_pran_not_feedback_updated_at on public.pran_not_feedback;
create trigger trg_pran_not_feedback_updated_at
  before update on public.pran_not_feedback
  for each row execute function public.pran_not_set_updated_at();

-- Insertion : impose l'auteur, l'état initial, l'instantané du profil et une limite anti-spam
create or replace function public.pran_not_feedback_before_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
  v_faculty text;
begin
  if public.pran_not_is_admin() then
    new.user_id := coalesce(new.user_id, auth.uid());
  else
    if auth.uid() is null then
      raise exception 'auth required' using errcode = '42501';
    end if;
    if exists (select 1 from public.pran_not_profiles where id = auth.uid() and is_banned) then
      raise exception 'account_banned' using errcode = '42501';
    end if;
    new.user_id := auth.uid();
    new.created_at := now();
    new.status := 'new';
    new.is_published := false;
    new.published_at := null;
    new.admin_reply := null;
    new.replied_at := null;

    if (
      select count(*) from public.pran_not_feedback
      where user_id = new.user_id and created_at > now() - interval '1 day'
    ) >= 5 then
      raise exception 'feedback_rate_limit' using errcode = 'P0001';
    end if;
  end if;

  select p.full_name, coalesce(f.name_ht, p.faculty_id)
    into v_name, v_faculty
  from public.pran_not_profiles p
  left join public.pran_not_faculties f on f.id = p.faculty_id
  where p.id = new.user_id;

  new.author_name := nullif(btrim(coalesce(v_name, '')), '');
  new.author_faculty := v_faculty;
  new.message := btrim(new.message);
  return new;
end;
$$;

drop trigger if exists trg_pran_not_feedback_before_insert on public.pran_not_feedback;
create trigger trg_pran_not_feedback_before_insert
  before insert on public.pran_not_feedback
  for each row execute function public.pran_not_feedback_before_insert();

-- Mise à jour (admin) : horodatage de publication et de réponse
create or replace function public.pran_not_feedback_before_update()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.is_published and not coalesce(old.is_published, false) then
    new.published_at := now();
  elsif not new.is_published then
    new.published_at := null;
  end if;

  if new.admin_reply is distinct from old.admin_reply then
    new.admin_reply := nullif(btrim(coalesce(new.admin_reply, '')), '');
    new.replied_at := case when new.admin_reply is null then null else now() end;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_pran_not_feedback_before_update on public.pran_not_feedback;
create trigger trg_pran_not_feedback_before_update
  before update on public.pran_not_feedback
  for each row execute function public.pran_not_feedback_before_update();

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.pran_not_feedback enable row level security;

drop policy if exists "pran_not_feedback_select" on public.pran_not_feedback;
create policy "pran_not_feedback_select" on public.pran_not_feedback
  for select to authenticated
  using (user_id = auth.uid() or public.pran_not_is_admin());

drop policy if exists "pran_not_feedback_insert" on public.pran_not_feedback;
create policy "pran_not_feedback_insert" on public.pran_not_feedback
  for insert to authenticated
  with check (user_id = auth.uid() or public.pran_not_is_admin());

drop policy if exists "pran_not_feedback_admin_update" on public.pran_not_feedback;
create policy "pran_not_feedback_admin_update" on public.pran_not_feedback
  for update to authenticated
  using (public.pran_not_is_admin())
  with check (public.pran_not_is_admin());

drop policy if exists "pran_not_feedback_delete" on public.pran_not_feedback;
create policy "pran_not_feedback_delete" on public.pran_not_feedback
  for delete to authenticated
  using (public.pran_not_is_admin() or (user_id = auth.uid() and not is_published));

grant select, insert, update, delete on public.pran_not_feedback to authenticated;
revoke all on public.pran_not_feedback from anon;

-- ---------------------------------------------------------------------
-- RPC publique : avis publiés (page d'accueil). Nom abrégé « Prénom N. ».
-- ---------------------------------------------------------------------
create or replace function public.pran_not_public_reviews(p_limit int default 9)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'count', (select count(*) from public.pran_not_feedback where is_published),
    'average', (select round(avg(rating)::numeric, 1) from public.pran_not_feedback where is_published),
    'items', coalesce((
      select jsonb_agg(row_to_json(t) order by t.published_at desc)
      from (
        select
          f.id,
          f.rating,
          f.category,
          f.message,
          f.author_faculty,
          f.published_at,
          case
            when n.parts is null or cardinality(n.parts) = 0 then null
            when cardinality(n.parts) = 1 then n.parts[1]
            else n.parts[1] || ' ' || left(n.parts[cardinality(n.parts)], 1) || '.'
          end as author_name
        from public.pran_not_feedback f
        left join lateral (
          select regexp_split_to_array(nullif(btrim(f.author_name), ''), '\s+') as parts
        ) n on true
        where f.is_published
        order by f.published_at desc
        limit least(greatest(coalesce(p_limit, 9), 1), 30)
      ) t
    ), '[]'::jsonb)
  );
$$;

revoke execute on function public.pran_not_public_reviews(int) from public;
grant execute on function public.pran_not_public_reviews(int) to anon, authenticated;
revoke execute on function public.pran_not_feedback_before_insert() from public, anon, authenticated;
revoke execute on function public.pran_not_feedback_before_update() from public, anon, authenticated;
