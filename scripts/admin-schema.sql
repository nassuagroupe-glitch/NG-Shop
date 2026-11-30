-- ============================================================
-- NG-Shop — Espace administrateur (produits, photos, caisse)
-- À exécuter UNE fois dans Supabase → SQL Editor → New query → Run.
-- Le script peut être relancé sans danger (il ne duplique rien).
-- ============================================================

-- ---------- Gérants autorisés ----------
-- Seuls les comptes dont l'email figure ici ont les droits d'administration
-- (être simplement connecté ne suffit pas).
create table if not exists gerants (email text primary key);
alter table gerants enable row level security;
insert into gerants (email) values ('ng@nassua.com') on conflict do nothing;

create or replace function is_gerant()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from gerants where lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;

grant execute on function is_gerant() to anon, authenticated;

-- ---------- Produits ----------
create table if not exists products (
  id text primary key,
  position integer not null default 0,
  name text not null,
  cat text not null,
  price integer not null check (price >= 0),
  stock integer not null default 0 check (stock >= 0),
  code text not null unique,
  image text,
  blurb text not null default '',
  specs jsonb not null default '[]'::jsonb,
  visible boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table products enable row level security;

drop policy if exists "public can select visible products" on products;
create policy "public can select visible products" on products
  for select to anon, authenticated using (visible = true);

drop policy if exists "authenticated can select all products" on products;
create policy "authenticated can select all products" on products
  for select to authenticated using (is_gerant());

drop policy if exists "authenticated can insert products" on products;
create policy "authenticated can insert products" on products
  for insert to authenticated with check (is_gerant());

drop policy if exists "authenticated can update products" on products;
create policy "authenticated can update products" on products
  for update to authenticated using (is_gerant());

drop policy if exists "authenticated can delete products" on products;
create policy "authenticated can delete products" on products
  for delete to authenticated using (is_gerant());

-- ---------- Photos produits (Supabase Storage, bucket public) ----------
insert into storage.buckets (id, name, public)
values ('products', 'products', true)
on conflict (id) do update set public = true;

drop policy if exists "gerant upload product images" on storage.objects;
create policy "gerant upload product images" on storage.objects
  for insert to authenticated with check (bucket_id = 'products' and is_gerant());

drop policy if exists "gerant update product images" on storage.objects;
create policy "gerant update product images" on storage.objects
  for update to authenticated using (bucket_id = 'products' and is_gerant());

drop policy if exists "gerant delete product images" on storage.objects;
create policy "gerant delete product images" on storage.objects
  for delete to authenticated using (bucket_id = 'products' and is_gerant());

-- ---------- Ventes caisse ----------
create table if not exists sales (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  items jsonb not null,
  payment_method text not null,
  total integer not null
);

alter table sales enable row level security;

drop policy if exists "authenticated can select sales" on sales;
create policy "authenticated can select sales" on sales
  for select to authenticated using (is_gerant());

drop policy if exists "authenticated can insert sales" on sales;
create policy "authenticated can insert sales" on sales
  for insert to authenticated with check (is_gerant());

drop policy if exists "authenticated can delete sales" on sales;
create policy "authenticated can delete sales" on sales
  for delete to authenticated using (is_gerant());

-- Encaisser : relit les prix en base, enregistre la vente et décrémente le
-- stock dans une seule transaction. Réservé au gérant connecté.
create or replace function record_sale(p_items jsonb, p_payment text)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  it jsonb;
  prod products%rowtype;
  q integer;
  total_amount integer := 0;
  lines jsonb := '[]'::jsonb;
  new_id uuid;
begin
  if not is_gerant() then
    raise exception 'Connexion gérant requise';
  end if;
  if jsonb_array_length(p_items) = 0 then
    raise exception 'Vente vide';
  end if;

  for it in select * from jsonb_array_elements(p_items) loop
    q := greatest((it->>'qty')::integer, 1);
    select * into prod from products where id = it->>'id' for update;
    if not found then
      raise exception 'Produit introuvable : %', it->>'id';
    end if;
    total_amount := total_amount + prod.price * q;
    lines := lines || jsonb_build_array(jsonb_build_object(
      'id', prod.id, 'name', prod.name, 'code', prod.code, 'price', prod.price, 'qty', q));
    update products set stock = greatest(stock - q, 0), updated_at = now() where id = prod.id;
  end loop;

  insert into sales (items, payment_method, total)
  values (lines, p_payment, total_amount)
  returning id into new_id;

  return jsonb_build_object('id', new_id, 'total', total_amount);
end;
$$;

revoke execute on function record_sale(jsonb, text) from public, anon;
grant execute on function record_sale(jsonb, text) to authenticated;

-- ---------- Commandes et avis : réservés aux gérants ----------
drop policy if exists "authenticated can select orders" on orders;
create policy "authenticated can select orders" on orders
  for select to authenticated using (is_gerant());
drop policy if exists "authenticated can update orders" on orders;
create policy "authenticated can update orders" on orders
  for update to authenticated using (is_gerant());
drop policy if exists "authenticated can delete orders" on orders;
create policy "authenticated can delete orders" on orders
  for delete to authenticated using (is_gerant());

drop policy if exists "authenticated can select all reviews" on reviews;
create policy "authenticated can select all reviews" on reviews
  for select to authenticated using (is_gerant());
drop policy if exists "authenticated can update reviews" on reviews;
create policy "authenticated can update reviews" on reviews
  for update to authenticated using (is_gerant());
drop policy if exists "authenticated can delete reviews" on reviews;
create policy "authenticated can delete reviews" on reviews
  for delete to authenticated using (is_gerant());

-- ---------- Temps réel ----------
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'products') then
    alter publication supabase_realtime add table products;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'sales') then
    alter publication supabase_realtime add table sales;
  end if;
end $$;

-- ---------- Reprise du catalogue existant ----------
-- (ne remplace jamais un produit déjà présent en base)
