-- 숏폼 영상(AI 각색) — 회원별 힉스필드 API 키 + 탭 공개 단계
-- Supabase SQL Editor 에서 한 번 실행. (이미 있으면 건너뜀)

create table if not exists public.shortform_secrets (
  user_id uuid primary key references auth.users (id) on delete cascade,
  hf_key_enc text not null,      -- "키ID:시크릿" 을 secret-box 로 암호화
  key_last4 text not null,
  updated_at timestamptz not null default now()
);
alter table public.shortform_secrets enable row level security; -- 서버(service role)만 읽고 쓴다

create table if not exists public.shortform_settings (
  id int primary key default 1 check (id = 1),
  mode text not null default 'admin' check (mode in ('off', 'admin', 'all')),  -- 탭 공개: 꺼짐 / 관리자만 / 모든 회원
  updated_at timestamptz not null default now()
);
alter table public.shortform_settings enable row level security;
insert into public.shortform_settings (id, mode) values (1, 'admin') on conflict (id) do nothing;
