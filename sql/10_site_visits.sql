-- =====================================================================
-- PRAN NÒT - 10_site_visits.sql
-- Suivi des visiteurs, pages vues et clics sur les liens (par jour & mois)
-- =====================================================================

create table if not exists public.pran_not_site_visits (
  id uuid primary key default gen_random_uuid(),
  visitor_id text not null,
  session_id text,
  user_id uuid references auth.users(id) on delete set null,
  event_type text not null default 'page_view', -- 'page_view' | 'link_click'
  page_path text not null,
  referrer text,
  target_label text,
  device_type text, -- 'mobile' | 'tablet' | 'desktop'
  lang text default 'ht',
  created_at timestamptz not null default now()
);

create index if not exists idx_site_visits_created_at
  on public.pran_not_site_visits (created_at desc);

create index if not exists idx_site_visits_event_created
  on public.pran_not_site_visits (event_type, created_at desc);

create index if not exists idx_site_visits_visitor_created
  on public.pran_not_site_visits (visitor_id, created_at desc);

alter table public.pran_not_site_visits enable row level security;

drop policy if exists "anon_insert_site_visits" on public.pran_not_site_visits;
create policy "anon_insert_site_visits"
  on public.pran_not_site_visits
  for insert
  to anon, authenticated
  with check (true);

drop policy if exists "admin_read_site_visits" on public.pran_not_site_visits;
create policy "admin_read_site_visits"
  on public.pran_not_site_visits
  for select
  to authenticated
  using (public.pran_not_is_admin());

-- RPC Admin : statistiques visiteurs par jour (30 j), par mois (12 m), pages, sources et clics
create or replace function public.pran_not_admin_visit_stats()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today_start timestamptz := date_trunc('day', now());
  v_month_start timestamptz := date_trunc('month', now());
  v_30d_start timestamptz := date_trunc('day', now() - interval '29 days');
  v_12m_start timestamptz := date_trunc('month', now() - interval '11 months');
  v_res jsonb;
begin
  if not public.pran_not_is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'views_today', (
      select count(*) from public.pran_not_site_visits
      where event_type = 'page_view' and created_at >= v_today_start
    ),
    'unique_today', (
      select count(distinct visitor_id) from public.pran_not_site_visits
      where event_type = 'page_view' and created_at >= v_today_start
    ),
    'clicks_today', (
      select count(*) from public.pran_not_site_visits
      where event_type = 'link_click' and created_at >= v_today_start
    ),
    'views_month', (
      select count(*) from public.pran_not_site_visits
      where event_type = 'page_view' and created_at >= v_month_start
    ),
    'unique_month', (
      select count(distinct visitor_id) from public.pran_not_site_visits
      where event_type = 'page_view' and created_at >= v_month_start
    ),
    'clicks_month', (
      select count(*) from public.pran_not_site_visits
      where event_type = 'link_click' and created_at >= v_month_start
    ),
    'views_total', (
      select count(*) from public.pran_not_site_visits where event_type = 'page_view'
    ),
    'unique_total', (
      select count(distinct visitor_id) from public.pran_not_site_visits where event_type = 'page_view'
    ),
    'daily_30d', (
      select coalesce(jsonb_agg(row_to_json(t) order by t.day), '[]'::jsonb)
      from (
        select
          to_char(date_trunc('day', created_at), 'YYYY-MM-DD') as day,
          count(*) filter (where event_type = 'page_view') as views,
          count(distinct visitor_id) filter (where event_type = 'page_view') as unique_visitors,
          count(*) filter (where event_type = 'link_click') as clicks
        from public.pran_not_site_visits
        where created_at >= v_30d_start
        group by 1
      ) t
    ),
    'monthly_12m', (
      select coalesce(jsonb_agg(row_to_json(t) order by t.month), '[]'::jsonb)
      from (
        select
          to_char(date_trunc('month', created_at), 'YYYY-MM') as month,
          count(*) filter (where event_type = 'page_view') as views,
          count(distinct visitor_id) filter (where event_type = 'page_view') as unique_visitors,
          count(*) filter (where event_type = 'link_click') as clicks
        from public.pran_not_site_visits
        where created_at >= v_12m_start
        group by 1
      ) t
    ),
    'top_pages', (
      select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb)
      from (
        select
          page_path,
          count(*) as views,
          count(distinct visitor_id) as unique_visitors
        from public.pran_not_site_visits
        where event_type = 'page_view' and created_at >= v_30d_start
        group by page_path
        order by views desc
        limit 10
      ) t
    ),
    'top_referrers', (
      select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb)
      from (
        select
          coalesce(nullif(trim(referrer), ''), 'Direct') as source,
          count(*) as visits,
          count(distinct visitor_id) as unique_visitors
        from public.pran_not_site_visits
        where event_type = 'page_view' and created_at >= v_30d_start
        group by 1
        order by visits desc
        limit 8
      ) t
    ),
    'top_clicks', (
      select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb)
      from (
        select
          coalesce(nullif(trim(target_label), ''), page_path) as target_label,
          count(*) as clicks,
          count(distinct visitor_id) as unique_clickers
        from public.pran_not_site_visits
        where event_type = 'link_click' and created_at >= v_30d_start
        group by 1
        order by clicks desc
        limit 10
      ) t
    ),
    'devices_30d', (
      select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb)
      from (
        select
          coalesce(nullif(trim(device_type), ''), 'desktop') as device_type,
          count(distinct visitor_id) as unique_visitors
        from public.pran_not_site_visits
        where event_type = 'page_view' and created_at >= v_30d_start
        group by 1
      ) t
    )
  ) into v_res;

  return v_res;
end;
$$;

revoke execute on function public.pran_not_admin_visit_stats() from public, anon;
grant execute on function public.pran_not_admin_visit_stats() to authenticated;
