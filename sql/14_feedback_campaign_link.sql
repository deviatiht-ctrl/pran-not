-- Attach star-prompt responses to the active feedback request campaign.
-- Run after sql/11_feedback.sql and sql/11_feedback_broadcasts.sql.
alter table public.pran_not_feedback
  add column if not exists campaign_id uuid
  references public.pran_not_feedback_campaigns(id) on delete set null;

create index if not exists pran_not_feedback_campaign_idx
  on public.pran_not_feedback (campaign_id, created_at desc)
  where campaign_id is not null;

create unique index if not exists pran_not_feedback_campaign_user_idx
  on public.pran_not_feedback (campaign_id, user_id)
  where campaign_id is not null;
