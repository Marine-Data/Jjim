-- Dernière fois où le prix a vraiment été lu (price_checked_at = dernier essai, réussi ou non).
alter table public.achats_items add column if not exists price_read_at timestamptz;
