-- Jjim : listes d'achats (tables préfixées achats_, isolées par utilisateur via RLS)

create table if not exists public.achats_categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  note text,
  position int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.achats_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  category_id uuid references public.achats_categories(id) on delete set null,
  url text,
  title text not null check (char_length(title) between 1 and 300),
  price numeric(10,2),
  old_price numeric(10,2),
  currency text not null default 'EUR',
  image_url text,
  vendor text,
  note text,
  qty int not null default 1 check (qty between 1 and 99),
  chosen boolean not null default false,
  bought boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.achats_settings (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  budget numeric(10,2),
  updated_at timestamptz not null default now()
);

create index if not exists achats_categories_user_idx on public.achats_categories(user_id);
create index if not exists achats_items_user_idx on public.achats_items(user_id);
create index if not exists achats_items_category_idx on public.achats_items(category_id);

alter table public.achats_categories enable row level security;
alter table public.achats_items enable row level security;
alter table public.achats_settings enable row level security;

create policy "achats_categories_own" on public.achats_categories
  for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create policy "achats_items_own" on public.achats_items
  for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create policy "achats_settings_own" on public.achats_settings
  for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create or replace function public.achats_touch() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

create trigger achats_items_touch before update on public.achats_items
  for each row execute function public.achats_touch();
create trigger achats_settings_touch before update on public.achats_settings
  for each row execute function public.achats_touch();

-- Ce projet n'accorde pas les droits par défaut : on les donne explicitement aux comptes connectés.
grant select, insert, update, delete on public.achats_categories, public.achats_items, public.achats_settings to authenticated;
