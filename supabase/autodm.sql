-- 돈작가 자동 DM — Supabase SQL Editor에 통째로 붙여 넣고 Run (schema.sql 다음에 1번만)
-- 기존 표는 건드리지 않는다 (autodm_ 으로 시작하는 표만 새로 만든다).
-- 모든 표는 '행 보안(RLS)'만 켜고 정책은 두지 않는다 → 브라우저에서는 못 읽고, 서버(관리자 키)로만 읽고 쓴다.

-- 연결한 인스타그램 계정 (토큰은 암호화해서 보관)
create table if not exists public.autodm_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  ig_user_id text not null unique,
  username text not null default '',
  name text,
  picture text,
  token_enc text not null,
  token_expires_at timestamptz,
  status text not null default 'active' check (status in ('active', 'expired', 'disconnected')),
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists autodm_accounts_user on public.autodm_accounts (user_id);
alter table public.autodm_accounts enable row level security;

-- 자동 DM (한 줄 = 자동 DM 1개)
create table if not exists public.autodm_automations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  account_id uuid not null references public.autodm_accounts (id) on delete cascade,
  name text not null default '',
  enabled boolean not null default true,
  config jsonb not null,
  sent_count int not null default 0,
  last_sent_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists autodm_automations_account on public.autodm_automations (account_id);
alter table public.autodm_automations enable row level security;

-- 같은 댓글을 두 번 처리하지 않게 (인스타가 같은 알림을 여러 번 보낼 때가 있다)
create table if not exists public.autodm_seen (
  key text primary key,
  created_at timestamptz not null default now()
);
alter table public.autodm_seen enable row level security;

-- 발송 결과 기록 (동시에 여러 댓글이 와도 숫자가 안 꼬이게)
create or replace function public.autodm_result(p_automation uuid, p_error text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_error is null then
    update autodm_automations set sent_count = sent_count + 1, last_sent_at = now(), last_error = null where id = p_automation;
  else
    update autodm_automations set last_error = left(p_error, 300) where id = p_automation;
  end if;
end $$;
revoke all on function public.autodm_result(uuid, text) from public, anon, authenticated;

-- 운영 설정 (한 줄) — 관리자 화면(/autodm/settings)에서 바꾼다
-- mode: off = 전부 끔 / admin = 관리자만 시험 / all = 모든 회원
create table if not exists public.autodm_settings (
  id int primary key default 1 check (id = 1),
  mode text not null default 'admin' check (mode in ('off', 'admin', 'all')),
  app_id text,
  app_secret_enc text,
  config_id text,
  updated_at timestamptz not null default now()
);
alter table public.autodm_settings enable row level security;
alter table public.autodm_settings add column if not exists config_id text; -- 통합 로그인 구성 ID
insert into public.autodm_settings (id) values (1) on conflict (id) do nothing;
