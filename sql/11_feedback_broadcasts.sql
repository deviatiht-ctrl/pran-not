-- =====================================================================
-- PRAN NÒT - 11_feedback_broadcasts.sql
-- Avis et étoiles des étudiants (campagnes activables par l'admin)
-- + mode d'affichage popup/bannière sur les annonces/mises à jour.
-- =====================================================================

-- 1. Enrichir pran_not_announcements pour permettre des popups de mise à jour
alter table public.pran_not_announcements
  add column if not exists display_mode text not null default 'banner'
  check (display_mode in ('banner', 'modal'));

-- 2. Campagnes de demande d'avis (activées / désactivées par l'admin)
create table if not exists public.pran_not_feedback_campaigns (
  id             uuid primary key default gen_random_uuid(),
  title          text not null,
  prompt_text    text not null default '',
  active         boolean not null default false,
  allow_comment  boolean not null default true,
  created_by     uuid references auth.users(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index if not exists idx_feedback_campaigns_active
  on public.pran_not_feedback_campaigns (active, created_at desc);

drop trigger if exists trg_feedback_campaigns_updated_at on public.pran_not_feedback_campaigns;
create trigger trg_feedback_campaigns_updated_at
  before update on public.pran_not_feedback_campaigns
  for each row execute function public.pran_not_set_updated_at();

alter table public.pran_not_feedback_campaigns enable row level security;

drop policy if exists "pran_not_feedback_campaigns_read" on public.pran_not_feedback_campaigns;
create policy "pran_not_feedback_campaigns_read"
  on public.pran_not_feedback_campaigns
  for select
  to authenticated
  using (active = true or public.pran_not_is_admin());

drop policy if exists "pran_not_feedback_campaigns_admin" on public.pran_not_feedback_campaigns;
create policy "pran_not_feedback_campaigns_admin"
  on public.pran_not_feedback_campaigns
  for all
  to authenticated
  using (public.pran_not_is_admin())
  with check (public.pran_not_is_admin());

grant select, insert, update, delete on public.pran_not_feedback_campaigns to authenticated;

-- 3. Avis & notes (étoiles 1-5) soumis par les étudiants
create table if not exists public.pran_not_student_feedback (
  id           uuid primary key default gen_random_uuid(),
  campaign_id  uuid references public.pran_not_feedback_campaigns(id) on delete set null,
  user_id      uuid not null references auth.users(id) on delete cascade,
  rating       smallint not null check (rating between 1 and 5),
  category     text not null default 'general' check (category in ('general', 'praise', 'feature', 'bug')),
  comment      text,
  status       text not null default 'new' check (status in ('new', 'read', 'archived')),
  created_at   timestamptz not null default now()
);

create index if not exists idx_student_feedback_created_at
  on public.pran_not_student_feedback (created_at desc);

create index if not exists idx_student_feedback_status
  on public.pran_not_student_feedback (status, created_at desc);

create unique index if not exists idx_student_feedback_campaign_user
  on public.pran_not_student_feedback (campaign_id, user_id)
  where campaign_id is not null;

alter table public.pran_not_student_feedback enable row level security;

drop policy if exists "pran_not_student_feedback_insert_own" on public.pran_not_student_feedback;
create policy "pran_not_student_feedback_insert_own"
  on public.pran_not_student_feedback
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "pran_not_student_feedback_select" on public.pran_not_student_feedback;
create policy "pran_not_student_feedback_select"
  on public.pran_not_student_feedback
  for select
  to authenticated
  using ((select auth.uid()) = user_id or public.pran_not_is_admin());

drop policy if exists "pran_not_student_feedback_admin_update" on public.pran_not_student_feedback;
create policy "pran_not_student_feedback_admin_update"
  on public.pran_not_student_feedback
  for update
  to authenticated
  using (public.pran_not_is_admin())
  with check (public.pran_not_is_admin());

drop policy if exists "pran_not_student_feedback_admin_delete" on public.pran_not_student_feedback;
create policy "pran_not_student_feedback_admin_delete"
  on public.pran_not_student_feedback
  for delete
  to authenticated
  using (public.pran_not_is_admin());

grant select, insert, update, delete on public.pran_not_student_feedback to authenticated;

-- 4. Campagne par défaut (inactive au départ, prête à être activée dans l'admin)
insert into public.pran_not_feedback_campaigns (title, prompt_text, active, allow_comment)
select
  'Kijan ou jwenn Pran Nòt ?',
  'Bay nou yon nòt ak etwal epi pataje avis ou pou n ka kontinye amelyore eksperyans etid ou.',
  false,
  true
where not exists (select 1 from public.pran_not_feedback_campaigns);
