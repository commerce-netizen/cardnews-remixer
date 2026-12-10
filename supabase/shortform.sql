-- 숏폼 영상 탭 공개 단계 (off / admin / all) + 테스터 이메일. 기본: 관리자만
create table if not exists public.shortform_settings (
  id int primary key default 1 check (id = 1),
  mode text not null default 'admin' check (mode in ('off', 'admin', 'all')),
  testers text[] not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.shortform_settings add column if not exists testers text[] not null default '{}';
alter table public.shortform_settings enable row level security;
insert into public.shortform_settings (id, mode) values (1, 'admin') on conflict (id) do nothing;

-- (이전 버전에서 만들었다면) 힉스필드 키 테이블은 더 이상 안 씀
drop table if exists public.shortform_secrets;
