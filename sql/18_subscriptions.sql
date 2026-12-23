-- =====================================================================
-- PRAN NÒT - 18_subscriptions.sql
-- Système d'abonnements SaaS (Plans 250 / 500 / 1000 GDS + Essai 7 jours)
-- Paiements via PlopPlop (Pay'm)
-- =====================================================================

-- 1. Table des plans d'abonnement
create table if not exists public.pran_not_plans (
  id            text primary key, -- 'starter', 'pro', 'vip'
  name_ht       text not null,
  name_fr       text not null,
  tagline_ht    text not null default '',
  tagline_fr    text not null default '',
  price_gds     int  not null check (price_gds >= 0),
  duration_days int  not null default 30,
  is_popular    boolean not null default false,
  is_active     boolean not null default true,
  sort_order    int  not null default 0,
  limits        jsonb not null default '{}'::jsonb,
  features_ht   jsonb not null default '[]'::jsonb,
  features_fr   jsonb not null default '[]'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- 2. Table des abonnements utilisateurs
create table if not exists public.pran_not_subscriptions (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null unique references public.pran_not_profiles(id) on delete cascade,
  plan_id              text references public.pran_not_plans(id) on delete set null,
  status               text not null default 'trialing'
                         check (status in ('trialing', 'active', 'expired', 'cancelled', 'pending_payment')),
  trial_ends_at        timestamptz,
  current_period_start timestamptz,
  current_period_end   timestamptz,
  cancelled_at         timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create index if not exists pran_not_subscriptions_status_idx on public.pran_not_subscriptions(status);
create index if not exists pran_not_subscriptions_plan_idx on public.pran_not_subscriptions(plan_id);

-- 3. Table des paiements (PlopPlop / Pay'm & Manuel Admin)
create table if not exists public.pran_not_payments (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.pran_not_profiles(id) on delete cascade,
  subscription_id    uuid references public.pran_not_subscriptions(id) on delete set null,
  plan_id            text not null references public.pran_not_plans(id) on delete restrict,
  amount_gds         int  not null check (amount_gds > 0),
  currency           text not null default 'HTG',
  provider           text not null default 'plopplop',
  provider_tx_id     text,
  provider_reference text unique,
  status             text not null default 'pending'
                       check (status in ('pending', 'completed', 'failed', 'refunded')),
  metadata           jsonb not null default '{}'::jsonb,
  paid_at            timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index if not exists pran_not_payments_user_idx on public.pran_not_payments(user_id);
create index if not exists pran_not_payments_status_idx on public.pran_not_payments(status);
create index if not exists pran_not_payments_ref_idx on public.pran_not_payments(provider_reference);

-- Triggers updated_at
drop trigger if exists pran_not_plans_updated_at on public.pran_not_plans;
create trigger pran_not_plans_updated_at
  before update on public.pran_not_plans
  for each row execute function public.pran_not_set_updated_at();

drop trigger if exists pran_not_subscriptions_updated_at on public.pran_not_subscriptions;
create trigger pran_not_subscriptions_updated_at
  before update on public.pran_not_subscriptions
  for each row execute function public.pran_not_set_updated_at();

drop trigger if exists pran_not_payments_updated_at on public.pran_not_payments;
create trigger pran_not_payments_updated_at
  before update on public.pran_not_payments
  for each row execute function public.pran_not_set_updated_at();

-- 4. Seed des 3 plans (250 GDS, 500 GDS, 1000 GDS)
insert into public.pran_not_plans (id, name_ht, name_fr, tagline_ht, tagline_fr, price_gds, duration_days, is_popular, sort_order, limits, features_ht, features_fr)
values
  (
    'starter',
    'Esansyèl',
    'Essentiel',
    'Pou pran nòt pwòp chak jou',
    'Pour prendre des notes propres chaque jour',
    250,
    30,
    false,
    1,
    '{"max_notes_per_month": 30, "max_courses": 5, "allow_audio_record": false, "allow_board_ocr": false, "allow_ai_tutor": false, "allow_live_share": false, "ai_daily_quota": 10}'::jsonb,
    '["Jiska 30 nòt pa mwa", "Jiska 5 kou aktif", "Flashcards & Quiz de baz", "Ekspòtasyon PDF", "Pa gen anrejistreman pwofesè", "Pa gen foto tablo (OCR)"]'::jsonb,
    '["Jusqu''à 30 notes par mois", "Jusqu''à 5 cours actifs", "Flashcards & Quiz de base", "Exportation PDF", "Pas d''enregistrement professeur", "Pas de photo tableau (OCR)"]'::jsonb
  ),
  (
    'pro',
    'Etidyan Pro',
    'Étudiant Pro',
    'Anrejistre pwofesè w + foto tablo ak AI',
    'Enregistrez vos profs + photo tableau avec IA',
    500,
    30,
    true,
    2,
    '{"max_notes_per_month": -1, "max_courses": -1, "allow_audio_record": true, "allow_board_ocr": true, "allow_ai_tutor": true, "allow_live_share": false, "ai_daily_quota": 60}'::jsonb,
    '["Nòt ak kou ilimite", "Anrejistreman pwofesè + Transkripsyon AI", "Foto tablo (OCR entèlijan)", "Titè AI pèsonèl (60 rekèt/jou)", "Flashcards & Egzamen AI otomatik"]'::jsonb,
    '["Notes et cours illimités", "Enregistrement professeur + Transcription IA", "Photo tableau (OCR intelligent)", "Tuteur IA personnel (60 req/jour)", "Flashcards & Examens IA automatiques"]'::jsonb
  ),
  (
    'vip',
    'Ekselans VIP',
    'Excellence VIP',
    'Tout puisans Pran Nòt san limit',
    'Toute la puissance de Pran Nòt sans limite',
    1000,
    30,
    false,
    3,
    '{"max_notes_per_month": -1, "max_courses": -1, "allow_audio_record": true, "allow_board_ocr": true, "allow_ai_tutor": true, "allow_live_share": true, "ai_daily_quota": 250}'::jsonb,
    '["Tout sa ki nan Etidyan Pro", "Titè AI Priyoritè (250 rekèt/jou)", "Klas Live & Pataj Nòt an dirèk", "Rapèl WhatsApp & Rezime otomatik", "Sipò VIP priyoritè"]'::jsonb,
    '["Tout ce qui est dans Étudiant Pro", "Tuteur IA Prioritaire (250 req/jour)", "Cours Live & Partage de notes en direct", "Rappels WhatsApp & Résumés automatiques", "Support VIP prioritaire"]'::jsonb
  )
on conflict (id) do update set
  name_ht = excluded.name_ht,
  name_fr = excluded.name_fr,
  tagline_ht = excluded.tagline_ht,
  tagline_fr = excluded.tagline_fr,
  price_gds = excluded.price_gds,
  duration_days = excluded.duration_days,
  is_popular = excluded.is_popular,
  sort_order = excluded.sort_order,
  limits = excluded.limits,
  features_ht = excluded.features_ht,
  features_fr = excluded.features_fr;

-- 5. Trigger automatique : 7 jours d'essai gratuit pour chaque nouvel utilisateur
create or replace function public.pran_not_grant_trial_on_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.pran_not_subscriptions (user_id, plan_id, status, trial_ends_at)
  values (new.id, 'pro', 'trialing', now() + interval '7 days')
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists pran_not_profile_trial_trigger on public.pran_not_profiles;
create trigger pran_not_profile_trial_trigger
  after insert on public.pran_not_profiles
  for each row execute function public.pran_not_grant_trial_on_profile();

-- 6. Backfill : tous les utilisateurs déjà inscrits reçoivent 7 jours d'essai gratuit
insert into public.pran_not_subscriptions (user_id, plan_id, status, trial_ends_at)
select p.id, 'pro', 'trialing', now() + interval '7 days'
from public.pran_not_profiles p
where not exists (
  select 1 from public.pran_not_subscriptions s where s.user_id = p.id
);

-- 7. RLS (Row Level Security)
alter table public.pran_not_plans enable row level security;
alter table public.pran_not_subscriptions enable row level security;
alter table public.pran_not_payments enable row level security;

-- Plans : lecture publique pour tout le monde
drop policy if exists "plans_select_all" on public.pran_not_plans;
create policy "plans_select_all" on public.pran_not_plans
  for select using (is_active = true or public.pran_not_is_admin());

drop policy if exists "plans_admin_all" on public.pran_not_plans;
create policy "plans_admin_all" on public.pran_not_plans
  for all to authenticated
  using (public.pran_not_is_admin())
  with check (public.pran_not_is_admin());

-- Abonnements : l'utilisateur lit son propre abonnement ; l'admin lit/modifie tout
drop policy if exists "subscriptions_select_own" on public.pran_not_subscriptions;
create policy "subscriptions_select_own" on public.pran_not_subscriptions
  for select to authenticated
  using ((select auth.uid()) = user_id or public.pran_not_is_admin());

drop policy if exists "subscriptions_admin_all" on public.pran_not_subscriptions;
create policy "subscriptions_admin_all" on public.pran_not_subscriptions
  for all to authenticated
  using (public.pran_not_is_admin())
  with check (public.pran_not_is_admin());

-- Paiements : l'utilisateur lit ses propres paiements ; l'admin lit/modifie tout
drop policy if exists "payments_select_own" on public.pran_not_payments;
create policy "payments_select_own" on public.pran_not_payments
  for select to authenticated
  using ((select auth.uid()) = user_id or public.pran_not_is_admin());

drop policy if exists "payments_admin_all" on public.pran_not_payments;
create policy "payments_admin_all" on public.pran_not_payments
  for all to authenticated
  using (public.pran_not_is_admin())
  with check (public.pran_not_is_admin());

-- Accès Data API
grant select on public.pran_not_plans to anon, authenticated;
grant select on public.pran_not_subscriptions to authenticated;
grant select on public.pran_not_payments to authenticated;
