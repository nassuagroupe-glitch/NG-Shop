-- ============================================================
-- NG-Shop — Paiement en ligne (CinetPay) + demandes de maintenance
-- À exécuter UNE fois dans Supabase → SQL Editor → New query → Run.
-- Peut être relancé sans danger. Nécessite supabase-admin.sql (is_gerant).
-- ============================================================

-- ---------- Commandes : suivi du paiement ----------
alter table orders add column if not exists payment_status text not null default 'À la livraison';
alter table orders add column if not exists transaction_id text;
alter table orders add column if not exists paid_at timestamptz;

-- recréée pour inclure les nouvelles colonnes
create or replace function get_order_by_id(order_id uuid)
returns setof orders
language sql
security definer
set search_path = public
as $$
  select * from orders where id = order_id;
$$;
grant execute on function get_order_by_id(uuid) to anon, authenticated;

-- ---------- Demandes de maintenance ----------
create table if not exists maintenance_requests (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  service text not null,
  price integer not null default 0,
  inter_type text not null,
  slot text not null,
  equipment text,
  symptoms text,
  customer jsonb not null,
  status text not null default 'Nouvelle',
  payment_method text not null default 'Après intervention',
  payment_status text not null default 'Non payée',
  transaction_id text,
  paid_at timestamptz
);

alter table maintenance_requests enable row level security;

drop policy if exists "gerant can select maintenance" on maintenance_requests;
create policy "gerant can select maintenance" on maintenance_requests
  for select to authenticated using (is_gerant());
drop policy if exists "gerant can update maintenance" on maintenance_requests;
create policy "gerant can update maintenance" on maintenance_requests
  for update to authenticated using (is_gerant());
drop policy if exists "gerant can delete maintenance" on maintenance_requests;
create policy "gerant can delete maintenance" on maintenance_requests
  for delete to authenticated using (is_gerant());

-- Dépôt d'une demande par un visiteur (le prix réel est recalculé côté
-- serveur au moment du paiement en ligne).
create or replace function create_maintenance_request(
  p_service text, p_price integer, p_inter_type text, p_slot text,
  p_equipment text, p_symptoms text, p_customer jsonb, p_payment_method text
)
returns uuid
language sql
security definer
set search_path = public
as $$
  insert into maintenance_requests (service, price, inter_type, slot, equipment, symptoms, customer, payment_method)
  values (p_service, greatest(p_price, 0), p_inter_type, p_slot, nullif(trim(p_equipment), ''), nullif(trim(p_symptoms), ''), p_customer, p_payment_method)
  returning id;
$$;
grant execute on function create_maintenance_request(text, integer, text, text, text, text, jsonb, text) to anon, authenticated;

-- ---------- Paiements CinetPay ----------
-- Écrit uniquement par le serveur (fonctions Vercel, clé service_role).
create table if not exists payments (
  transaction_id text primary key,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  kind text not null check (kind in ('order', 'maintenance')),
  ref uuid not null,
  amount integer not null,
  status text not null default 'EN_ATTENTE',
  payment_method text,
  raw jsonb
);

alter table payments enable row level security;

drop policy if exists "gerant can select payments" on payments;
create policy "gerant can select payments" on payments
  for select to authenticated using (is_gerant());

-- Le client revient de CinetPay avec son numéro de transaction : il peut
-- connaître le statut de CETTE transaction uniquement.
create or replace function get_payment_status(p_transaction_id text)
returns table (kind text, ref uuid, amount integer, status text)
language sql
security definer
set search_path = public
as $$
  select kind, ref, amount, status from payments where transaction_id = p_transaction_id;
$$;
grant execute on function get_payment_status(text) to anon, authenticated;

-- ---------- Temps réel ----------
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'maintenance_requests') then
    alter publication supabase_realtime add table maintenance_requests;
  end if;
end $$;
