-- « Code oublié ? » : adresse e-mail de secours reliée à un profil.
-- Lisible et modifiable uniquement par le serveur (fonction achats-recover), jamais depuis le navigateur.
create table if not exists public.achats_recovery (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique check (email = lower(btrim(email))),
  created_at timestamptz not null default now()
);
alter table public.achats_recovery enable row level security;
revoke all on public.achats_recovery from anon, authenticated;
grant select on public.achats_recovery to service_role;
