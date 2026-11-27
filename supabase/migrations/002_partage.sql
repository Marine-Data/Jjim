-- Partage d'une liste (une catégorie) ou de tout un profil par lien.
create table if not exists public.achats_shares (
  token uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  category_id uuid references public.achats_categories(id) on delete cascade,
  created_at timestamptz not null default now()
);
create unique index if not exists achats_shares_one_per_target on public.achats_shares(user_id, coalesce(category_id, '00000000-0000-0000-0000-000000000000'::uuid));
alter table public.achats_shares enable row level security;
create policy "achats_shares_own" on public.achats_shares for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
grant select, insert, delete on public.achats_shares to authenticated;

-- Lecture publique d'une liste partagée : seulement avec le jeton, seulement les articles pas encore achetés, sans les notes.
create or replace function public.achats_shared(p_token uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'owner', coalesce(u.raw_user_meta_data->>'jjim_name', 'Quelqu''un'),
    'category', c.name,
    'categories', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name) order by k.position, k.created_at)
        from public.achats_categories k where k.user_id = s.user_id and (s.category_id is null or k.id = s.category_id)), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'category_id', i.category_id, 'title', i.title, 'price', i.price,
        'old_price', i.old_price, 'url', i.url, 'image_url', i.image_url, 'vendor', i.vendor, 'qty', i.qty, 'chosen', i.chosen) order by i.created_at desc)
        from public.achats_items i where i.user_id = s.user_id and not i.bought and (s.category_id is null or i.category_id = s.category_id)), '[]'::jsonb)
  )
  from public.achats_shares s
  join auth.users u on u.id = s.user_id
  left join public.achats_categories c on c.id = s.category_id
  where s.token = p_token
$$;
revoke all on function public.achats_shared(uuid) from public;
grant execute on function public.achats_shared(uuid) to anon, authenticated;
