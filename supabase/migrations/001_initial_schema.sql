-- PromptTrackr Initial Schema
-- Creates all tables, RLS policies, indexes, and triggers

-- Enable UUID extension
create extension if not exists "uuid-ossp";

-- =============================================================================
-- TABLES
-- =============================================================================

-- Users (profile data, linked to auth.users)
create table public.users (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  created_at timestamptz not null default now(),
  subscription_tier text not null default 'free'
    check (subscription_tier in ('free', 'pro', 'team', 'enterprise')),
  display_name text,
  avatar_url text
);

-- Sessions (grouping of interactions in a single tool usage window)
create table public.sessions (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references public.users(id) on delete cascade,
  tool text not null check (tool in ('chatgpt', 'claude', 'copilot', 'cursor', 'other')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  prompt_count integer not null default 0,
  avg_pes real not null default 0
);

-- Interactions (individual prompt/response pairs scored by PES)
create table public.interactions (
  id uuid primary key default uuid_generate_v4(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  timestamp timestamptz not null default now(),
  tool text not null,
  prompt_score real not null,
  token_count integer not null default 0,
  dimensions_json jsonb not null,
  metadata jsonb
);

-- Daily Metrics (pre-aggregated daily rollups)
create table public.daily_metrics (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references public.users(id) on delete cascade,
  date date not null,
  total_prompts integer not null default 0,
  avg_pes real not null default 0,
  total_tokens integer not null default 0,
  tool_breakdown jsonb not null default '{}'::jsonb,
  dimension_averages jsonb not null default '{}'::jsonb,
  unique (user_id, date)
);

-- Improvement Trends (weekly insight snapshots)
create table public.improvement_trends (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references public.users(id) on delete cascade,
  week date not null,
  pes_delta real not null default 0,
  top_improving_dimension text not null,
  insight_text text not null,
  unique (user_id, week)
);

-- =============================================================================
-- INDEXES
-- =============================================================================

create index idx_sessions_user_id on public.sessions(user_id);
create index idx_sessions_started_at on public.sessions(started_at);

create index idx_interactions_user_id on public.interactions(user_id);
create index idx_interactions_session_id on public.interactions(session_id);
create index idx_interactions_timestamp on public.interactions(timestamp);

create index idx_daily_metrics_user_id on public.daily_metrics(user_id);
create index idx_daily_metrics_date on public.daily_metrics(date);
create index idx_daily_metrics_user_date on public.daily_metrics(user_id, date);

create index idx_improvement_trends_user_id on public.improvement_trends(user_id);
create index idx_improvement_trends_week on public.improvement_trends(week);

-- =============================================================================
-- ROW LEVEL SECURITY
-- =============================================================================

alter table public.users enable row level security;
alter table public.sessions enable row level security;
alter table public.interactions enable row level security;
alter table public.daily_metrics enable row level security;
alter table public.improvement_trends enable row level security;

-- Users: can read and update own profile
create policy "Users can view own profile"
  on public.users for select
  using (auth.uid() = id);

create policy "Users can update own profile"
  on public.users for update
  using (auth.uid() = id);

-- Sessions: users can CRUD their own sessions
create policy "Users can view own sessions"
  on public.sessions for select
  using (auth.uid() = user_id);

create policy "Users can insert own sessions"
  on public.sessions for insert
  with check (auth.uid() = user_id);

create policy "Users can update own sessions"
  on public.sessions for update
  using (auth.uid() = user_id);

create policy "Users can delete own sessions"
  on public.sessions for delete
  using (auth.uid() = user_id);

-- Interactions: users can CRUD their own interactions
create policy "Users can view own interactions"
  on public.interactions for select
  using (auth.uid() = user_id);

create policy "Users can insert own interactions"
  on public.interactions for insert
  with check (auth.uid() = user_id);

create policy "Users can update own interactions"
  on public.interactions for update
  using (auth.uid() = user_id);

create policy "Users can delete own interactions"
  on public.interactions for delete
  using (auth.uid() = user_id);

-- Daily Metrics: users can read and write their own metrics
create policy "Users can view own daily metrics"
  on public.daily_metrics for select
  using (auth.uid() = user_id);

create policy "Users can insert own daily metrics"
  on public.daily_metrics for insert
  with check (auth.uid() = user_id);

create policy "Users can update own daily metrics"
  on public.daily_metrics for update
  using (auth.uid() = user_id);

-- Improvement Trends: users can read and write their own trends
create policy "Users can view own improvement trends"
  on public.improvement_trends for select
  using (auth.uid() = user_id);

create policy "Users can insert own improvement trends"
  on public.improvement_trends for insert
  with check (auth.uid() = user_id);

create policy "Users can update own improvement trends"
  on public.improvement_trends for update
  using (auth.uid() = user_id);

-- =============================================================================
-- TRIGGER: Auto-create user profile on auth signup
-- =============================================================================

create or replace function public.handle_new_user()
returns trigger as $$
begin
  insert into public.users (id, email)
  values (new.id, new.email);
  return new;
end;
$$ language plpgsql security definer;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
