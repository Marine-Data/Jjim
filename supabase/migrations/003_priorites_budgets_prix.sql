-- Priorités, budget par catégorie et historique des prix (appliquée le 27/11/2026)
alter table public.achats_items add column if not exists priority text check (priority in ('coeur','besoin','plus_tard'));
alter table public.achats_items add column if not exists price_checked_at timestamptz;
alter table public.achats_categories add column if not exists budget numeric(10,2);

create table if not exists public.achats_price_history (
  id bigint generated always as identity primary key,
  item_id uuid not null references public.achats_items(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  price numeric(10,2) not null,
  checked_at timestamptz not null default now()
);
create index if not exists achats_price_history_item on public.achats_price_history(item_id, checked_at);
create index if not exists achats_price_history_user on public.achats_price_history(user_id);
alter table public.achats_price_history enable row level security;
create policy achats_price_history_own on public.achats_price_history
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
-- saraillon ne donne pas de droits par défaut : à accorder explicitement
grant select, insert, delete on public.achats_price_history to authenticated;

insert into public.achats_price_history (item_id, user_id, price, checked_at)
select id, user_id, price, coalesce(updated_at, created_at) from public.achats_items
where price is not null and not exists (select 1 from public.achats_price_history h where h.item_id = achats_items.id);

-- Chaque nouveau prix est noté dans l'historique
create or replace function public.achats_log_price() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.price is not null and (tg_op = 'INSERT' or new.price is distinct from old.price) then
    insert into public.achats_price_history (item_id, user_id, price) values (new.id, new.user_id, new.price);
  end if;
  return new;
end $$;
drop trigger if exists achats_items_log_price on public.achats_items;
create trigger achats_items_log_price after insert or update of price on public.achats_items
  for each row execute function public.achats_log_price();
