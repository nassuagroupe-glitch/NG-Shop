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
insert into products (id, position, name, cat, price, stock, code, image, blurb, specs) values
  ('p1', 1, 'HP ProBook 450 G10', 'PC Portables', 425000, 7, 'NGS-1041', '/products/hp-probook-450-g10.jpg', 'Le poste de travail bureautique que nous déployons le plus : i5 13e génération, 16 Go, clavier AZERTY, châssis testé en atelier avant livraison.', '[{"k":"Processeur","v":"Intel Core i5-1335U"},{"k":"Mémoire","v":"16 Go DDR4"},{"k":"Stockage","v":"SSD NVMe 512 Go"},{"k":"Écran","v":"15,6\" Full HD antireflet"},{"k":"Garantie","v":"12 mois atelier NG"}]'::jsonb),
  ('p2', 2, 'Dell OptiPlex 7010 SFF', 'PC Bureaux', 310000, 4, 'NGS-2210', '/products/dell-optiplex-7010-sff.jpg', 'Unité centrale compacte pour comptabilité et caisse, alimentation 300 W remplaçable, quatre ports USB en façade.', '[{"k":"Processeur","v":"Intel Core i5-13500"},{"k":"Mémoire","v":"8 Go extensible 64 Go"},{"k":"Stockage","v":"SSD 256 Go"},{"k":"Format","v":"Small Form Factor"}]'::jsonb),
  ('p3', 3, 'Lenovo ThinkPad T14 Gen 4', 'PC Portables', 520000, 2, 'NGS-1077', '/products/lenovo-thinkpad-t14-gen4.jpg', 'Le portable des équipes en déplacement : clavier référence, charnières testées 25 000 cycles, station d''accueil compatible.', '[{"k":"Processeur","v":"Intel Core i7-1355U"},{"k":"Mémoire","v":"16 Go"},{"k":"Stockage","v":"SSD NVMe 1 To"},{"k":"Autonomie","v":"9 h en usage bureautique"}]'::jsonb),
  ('p4', 4, 'SSD NVMe Samsung 980 1 To', 'Composantes', 62000, 18, 'NGS-3301', '/products/ssd-nvme-samsung-980.jpg', 'La mise à niveau la plus rentable sur un poste lent. Clonage du système inclus en atelier.', '[{"k":"Interface","v":"PCIe 3.0 x4 NVMe"},{"k":"Lecture","v":"3 500 Mo/s"},{"k":"Endurance","v":"600 To écrits"}]'::jsonb),
  ('p5', 5, 'Mémoire DDR4 16 Go Kingston', 'Composantes', 34000, 25, 'NGS-3318', '/products/ram-ddr4-16go-kingston.png', 'Barrette 3200 MHz compatible avec la majorité des postes de bureau que nous vendons.', '[{"k":"Capacité","v":"16 Go"},{"k":"Fréquence","v":"3200 MHz"},{"k":"Format","v":"DIMM"}]'::jsonb),
  ('p6', 6, 'HP LaserJet Pro M211d', 'Imprimantes', 118000, 6, 'NGS-4102', '/products/hp-laserjet-pro-m211d.png', 'Laser monochrome recto-verso automatique, 29 pages/minute, toner disponible en boutique.', '[{"k":"Technologie","v":"Laser monochrome"},{"k":"Vitesse","v":"29 ppm"},{"k":"Recto-verso","v":"Automatique"}]'::jsonb),
  ('p7', 7, 'Epson EcoTank L3260', 'Imprimantes', 145000, 3, 'NGS-4119', '/products/epson-ecotank-l3260.jpg', 'Multifonction à réservoirs : le coût par page le plus bas du catalogue, Wi-Fi direct.', '[{"k":"Fonctions","v":"Impression, copie, scan"},{"k":"Encre","v":"Réservoirs rechargeables"},{"k":"Connexion","v":"Wi-Fi + USB"}]'::jsonb),
  ('p93', 8, 'Canon i-SENSYS MF657Cdw', 'Imprimantes', 385000, 4, 'NGS-4120', '/products/canon-isensys-mf657cdw.png', 'Multifonction laser couleur professionnelle, écran tactile, idéale pour un bureau avec impressions fréquentes.', '[{"k":"Technologie","v":"Laser couleur"},{"k":"Fonctions","v":"Impression, copie, scan, fax"},{"k":"Écran","v":"Tactile couleur"},{"k":"Connexion","v":"Wi-Fi + réseau"}]'::jsonb),
  ('p94', 9, 'HP LaserJet MFP 137fnw', 'Imprimantes', 195000, 6, 'NGS-4121', '/products/hp-laserjet-mfp-137fnw.png', 'Laser monochrome tout-en-un avec fax et chargeur automatique de documents, fiable pour un usage bureautique quotidien.', '[{"k":"Technologie","v":"Laser monochrome"},{"k":"Fonctions","v":"Impression, copie, scan, fax"},{"k":"Chargeur","v":"ADF inclus"},{"k":"Connexion","v":"Wi-Fi"}]'::jsonb),
  ('p95', 10, 'Canon PIXMA G2420', 'Imprimantes', 135000, 8, 'NGS-4122', '/products/canon-pixma-g2420.webp', 'Multifonction à réservoirs compacte, coût par page très bas, idéale pour un usage familial ou petit bureau.', '[{"k":"Technologie","v":"Jet d''encre à réservoirs"},{"k":"Fonctions","v":"Impression, copie, scan"},{"k":"Connexion","v":"USB"}]'::jsonb),
  ('p96', 11, 'Canon PIXMA G3460', 'Imprimantes', 165000, 5, 'NGS-4123', '/products/canon-pixma-g3460.png', 'Multifonction à réservoirs avec chargeur de documents, Wi-Fi intégré, pour un volume d''impression plus soutenu.', '[{"k":"Technologie","v":"Jet d''encre à réservoirs"},{"k":"Fonctions","v":"Impression, copie, scan"},{"k":"Chargeur","v":"ADF inclus"},{"k":"Connexion","v":"Wi-Fi"}]'::jsonb),
  ('p97', 12, 'HP DeskJet 2710', 'Imprimantes', 78000, 10, 'NGS-4124', '/products/hp-deskjet-2710.jpg', 'Multifonction jet d''encre couleur compacte et économique, connexion Wi-Fi pour l''impression depuis mobile.', '[{"k":"Technologie","v":"Jet d''encre couleur"},{"k":"Fonctions","v":"Impression, copie, scan"},{"k":"Connexion","v":"Wi-Fi"}]'::jsonb),
  ('p98', 13, 'Epson EcoTank L1110', 'Imprimantes', 98000, 8, 'NGS-4125', '/products/epson-ecotank-l1110.webp', 'Imprimante mono-fonction à réservoirs, très faible coût à la page, idéale pour de gros volumes d''impression.', '[{"k":"Technologie","v":"Jet d''encre à réservoirs"},{"k":"Fonctions","v":"Impression seule"},{"k":"Connexion","v":"USB"}]'::jsonb),
  ('p99', 14, 'Canon i-SENSYS LBP113w', 'Imprimantes', 92000, 9, 'NGS-4126', '/products/canon-isensys-lbp113w.png', 'Imprimante laser monochrome compacte avec Wi-Fi, format idéal pour un poste individuel.', '[{"k":"Technologie","v":"Laser monochrome"},{"k":"Fonctions","v":"Impression seule"},{"k":"Connexion","v":"Wi-Fi"}]'::jsonb),
  ('p100', 15, 'Canon PIXMA G3410', 'Imprimantes', 155000, 6, 'NGS-4127', '/products/canon-pixma-g3410.jpg', 'Multifonction à réservoirs avec Wi-Fi, bon compromis entre coût d''achat et coût d''usage.', '[{"k":"Technologie","v":"Jet d''encre à réservoirs"},{"k":"Fonctions","v":"Impression, copie, scan"},{"k":"Connexion","v":"Wi-Fi"}]'::jsonb),
  ('p101', 16, 'HP Laser 107a', 'Imprimantes', 75000, 10, 'NGS-4128', '/products/hp-laser-107a.jpg', 'Imprimante laser monochrome mono-fonction, simple et fiable pour un poste d''appoint.', '[{"k":"Technologie","v":"Laser monochrome"},{"k":"Fonctions","v":"Impression seule"},{"k":"Connexion","v":"USB"}]'::jsonb),
  ('p102', 17, 'HP LaserJet MFP M234sdw', 'Imprimantes', 210000, 6, 'NGS-4129', '/products/hp-laserjet-mfp-m234sdw.jpg', 'Multifonction laser monochrome avec recto-verso automatique, adaptée à un usage bureautique intensif.', '[{"k":"Technologie","v":"Laser monochrome"},{"k":"Fonctions","v":"Impression, copie, scan"},{"k":"Recto-verso","v":"Automatique"},{"k":"Connexion","v":"Wi-Fi"}]'::jsonb),
  ('p103', 18, 'Canon PIXMA G4470', 'Imprimantes', 225000, 4, 'NGS-4130', '/products/canon-pixma-g4470.jpg', 'Multifonction à réservoirs haut de gamme avec fax et chargeur de documents, pour un usage professionnel soutenu.', '[{"k":"Technologie","v":"Jet d''encre à réservoirs"},{"k":"Fonctions","v":"Impression, copie, scan, fax"},{"k":"Chargeur","v":"ADF inclus"},{"k":"Connexion","v":"Wi-Fi"}]'::jsonb),
  ('p104', 19, 'HP Smart Tank 585', 'Imprimantes', 175000, 6, 'NGS-4131', '/products/hp-smart-tank-585.jpg', 'Multifonction à réservoirs avec Wi-Fi et application mobile HP Smart, design compact.', '[{"k":"Technologie","v":"Jet d''encre à réservoirs"},{"k":"Fonctions","v":"Impression, copie, scan"},{"k":"Connexion","v":"Wi-Fi"}]'::jsonb),
  ('p8', 20, 'Switch TP-Link 8 ports Gigabit', 'Réseaux', 28000, 14, 'NGS-5203', '/products/switch-tplink-8ports.jpg', 'Boîtier métal non administrable, alimentation externe, idéal petite baie de bureau.', '[{"k":"Ports","v":"8 × 10/100/1000"},{"k":"Boîtier","v":"Métal, sans ventilateur"}]'::jsonb),
  ('p9', 21, 'Routeur Wi-Fi 6 Archer AX23', 'Réseaux', 47000, 9, 'NGS-5211', '/products/routeur-tplink-archer-ax23.jpg', 'Couvre un plateau de bureaux de 120 m², quatre antennes, gestion depuis mobile.', '[{"k":"Norme","v":"Wi-Fi 6 AX1800"},{"k":"Ports","v":"4 LAN Gigabit"}]'::jsonb),
  ('p105', 22, 'Routeur mobile 4G/5G LTE Pocket WiFi', 'Réseaux', 45000, 10, 'NGS-5212', '/products/routeur-mobile-lte-pocket.jpg', 'Routeur de poche 4G/5G, écran de contrôle intégré, pour une connexion mobile partagée jusqu''à plusieurs appareils.', '[{"k":"Réseau","v":"4G/5G LTE"},{"k":"Écran","v":"Écran couleur intégré"}]'::jsonb),
  ('p106', 23, 'Carte réseau PCIe Gigabit TP-Link TG-3468', 'Réseaux', 12000, 15, 'NGS-5213', '/products/carte-reseau-pcie-tplink-tg3468.jpg', 'Ajoute un port Ethernet Gigabit à une tour PC dépourvue de réseau filaire ou en panne.', '[{"k":"Interface","v":"PCI Express"},{"k":"Réseau","v":"Gigabit Ethernet"}]'::jsonb),
  ('p107', 24, 'Routeur mobile 4G Huawei E5573', 'Réseaux', 38000, 10, 'NGS-5214', '/products/routeur-mobile-huawei-e5573.jpg', 'Routeur 4G de poche fiable et compact, partage la connexion d''une carte SIM à plusieurs appareils.', '[{"k":"Réseau","v":"4G LTE"},{"k":"Format","v":"Portable, batterie intégrée"}]'::jsonb),
  ('p108', 25, 'Routeur Wi-Fi AC1200 TP-Link Archer C50', 'Réseaux', 32000, 12, 'NGS-5215', '/products/routeur-tplink-archer-c50.jpg', 'Routeur double bande quatre antennes, bonne couverture pour un appartement ou un petit bureau.', '[{"k":"Norme","v":"AC1200 double bande"},{"k":"Antennes","v":"4 × 5 dBi"}]'::jsonb),
  ('p109', 26, 'Répéteur Wi-Fi 300 Mbps', 'Réseaux', 12000, 15, 'NGS-5216', '/products/repeteur-wifi-300mbps.jpg', 'Prolonge la portée du réseau Wi-Fi jusqu''à 100 m, se branche directement sur une prise murale.', '[{"k":"Débit","v":"Jusqu''à 300 Mbps"},{"k":"Portée","v":"Jusqu''à 100 m"}]'::jsonb),
  ('p110', 27, 'Clé Wi-Fi USB N150 avec antenne', 'Réseaux', 7000, 20, 'NGS-5217', '/products/cle-wifi-usb-antenne.jpg', 'Ajoute le Wi-Fi à un poste de bureau qui n''en dispose pas, antenne orientable pour une meilleure réception.', '[{"k":"Débit","v":"Jusqu''à 150 Mbps"},{"k":"Interface","v":"USB"}]'::jsonb),
  ('p111', 28, 'Switch 5 ports TP-Link LiteWave LS1005', 'Réseaux', 15000, 15, 'NGS-5218', '/products/switch-tplink-ls1005.jpg', 'Switch compact plug-and-play sans ventilateur, idéal pour étendre un petit réseau filaire.', '[{"k":"Ports","v":"5 × 10/100 Mbps"},{"k":"Boîtier","v":"Sans ventilateur"}]'::jsonb),
  ('p112', 29, 'Clé Wi-Fi Nano USB TP-Link TL-WN725N', 'Réseaux', 6500, 20, 'NGS-5219', '/products/cle-wifi-nano-tplink-wn725n.jpg', 'Format ultra-compact quasi invisible une fois branché, idéal sur un poste portable ou en façade de tour.', '[{"k":"Débit","v":"Jusqu''à 150 Mbps"},{"k":"Format","v":"Nano USB"}]'::jsonb),
  ('p113', 30, 'Routeur mobile 4G Airtel Pocket WiFi M30 Pro', 'Réseaux', 42000, 8, 'NGS-5220', '/products/routeur-mobile-airtel-m30pro.jpg', 'Pack complet avec batterie de rechange, pour une connexion mobile 4G nomade toute la journée.', '[{"k":"Réseau","v":"4G LTE"},{"k":"Accessoires","v":"Batterie de rechange incluse"}]'::jsonb),
  ('p114', 31, 'Routeur mobile 5G+ LTE Mobile WiFi', 'Réseaux', 55000, 8, 'NGS-5221', '/products/routeur-mobile-5g-lte.jpg', 'Routeur de poche nouvelle génération, batterie 3000 mAh, port USB-C, pour les débits 5G les plus élevés.', '[{"k":"Réseau","v":"4G/5G LTE"},{"k":"Batterie","v":"3000 mAh, USB-C"}]'::jsonb),
  ('p115', 32, 'Répéteur Wi-Fi 4 antennes', 'Réseaux', 14000, 12, 'NGS-5222', '/products/repeteur-wifi-4antennes.jpg', 'Répéteur mural quatre antennes pour une portée renforcée, port Ethernet et prise EU intégrée.', '[{"k":"Antennes","v":"4"},{"k":"Ports","v":"1 × LAN"}]'::jsonb),
  ('p116', 33, 'Répéteur Wi-Fi avec port LAN', 'Réseaux', 13000, 12, 'NGS-5223', '/products/repeteur-wifi-lan.jpg', 'Répéteur compact avec bouton WPS et port LAN, installation en quelques secondes sur prise murale.', '[{"k":"Configuration","v":"Bouton WPS"},{"k":"Ports","v":"1 × LAN"}]'::jsonb),
  ('p10', 34, 'Onduleur APC 650 VA', 'Composantes', 39000, 11, 'NGS-3340', '/products/onduleur-apc-650va.jpg', 'Protège caisse et poste comptabilité des coupures et des micro-coupures secteur.', '[{"k":"Puissance","v":"650 VA / 360 W"},{"k":"Autonomie","v":"12 min à demi-charge"}]'::jsonb),
  ('p11', 35, 'Samsung Galaxy A15 128 Go', 'Téléphones & Tablettes', 145000, 12, 'NGS-6001', '/products/samsung-galaxy-a15.jpg', 'Smartphone Android polyvalent, écran 6,5" Super AMOLED, batterie 5000 mAh, idéal pour un usage professionnel comme personnel.', '[{"k":"Écran","v":"6,5\" Super AMOLED"},{"k":"Stockage","v":"128 Go"},{"k":"Mémoire","v":"4 Go RAM"},{"k":"Batterie","v":"5000 mAh"}]'::jsonb),
  ('p12', 36, 'Tablette Lenovo Tab M10 Plus', 'Téléphones & Tablettes', 98000, 8, 'NGS-6015', '/products/tablette-lenovo-tab-m10-plus.png', 'Tablette 10,6 pouces pour la prise de notes, la lecture de documents et les visioconférences en déplacement.', '[{"k":"Écran","v":"10,6\" Full HD"},{"k":"Stockage","v":"64 Go"},{"k":"Connectivité","v":"Wi-Fi"}]'::jsonb),
  ('p117', 37, 'Tecno Spark', 'Téléphones & Tablettes', 95000, 12, 'NGS-6016', '/products/tecno-spark-cameo.jpg', 'Smartphone abordable à l''anneau lumineux caractéristique autour du module photo.', '[{"k":"Écran","v":"6,6\" HD+"},{"k":"Mémoire","v":"4 Go RAM"},{"k":"Stockage","v":"128 Go"},{"k":"Caméra","v":"Triple capteur"}]'::jsonb),
  ('p118', 38, 'Tecno Camon 20 Pro', 'Téléphones & Tablettes', 165000, 8, 'NGS-6017', '/products/tecno-camon-argent.jpg', 'Milieu de gamme photo, écran AMOLED fluide, dos dégradé argent/noir.', '[{"k":"Écran","v":"6,7\" AMOLED"},{"k":"Mémoire","v":"8 Go RAM"},{"k":"Stockage","v":"256 Go"},{"k":"Caméra","v":"Triple 64 MP"}]'::jsonb),
  ('p119', 39, 'Samsung Galaxy A55 5G', 'Téléphones & Tablettes', 285000, 8, 'NGS-6018', '/products/samsung-galaxy-a55.jpg', 'Milieu de gamme Samsung récent, écran Super AMOLED, compatible réseaux 5G.', '[{"k":"Écran","v":"6,6\" Super AMOLED"},{"k":"Mémoire","v":"8 Go RAM"},{"k":"Stockage","v":"128 Go"},{"k":"Réseau","v":"5G"}]'::jsonb),
  ('p120', 40, 'Samsung Galaxy A14 5G', 'Téléphones & Tablettes', 145000, 10, 'NGS-6019', '/products/samsung-galaxy-a14.jpg', 'Entrée de gamme Samsung compatible 5G, bon rapport qualité-prix pour un usage courant.', '[{"k":"Écran","v":"6,6\" PLS LCD"},{"k":"Mémoire","v":"4 Go RAM"},{"k":"Stockage","v":"64 Go"},{"k":"Réseau","v":"5G"}]'::jsonb),
  ('p121', 41, 'Samsung Duos (téléphone classique)', 'Téléphones & Tablettes', 22000, 20, 'NGS-6020', '/products/samsung-duos-basique.jpg', 'Téléphone à touches double SIM, batterie longue durée, pour un usage simple ou en secours.', '[{"k":"Écran","v":"2,4\" couleur"},{"k":"SIM","v":"Double SIM"},{"k":"Type","v":"Téléphone classique"}]'::jsonb),
  ('p122', 42, 'Huawei P Smart 2021', 'Téléphones & Tablettes', 118000, 9, 'NGS-6021', '/products/huawei-p-smart-2021.jpg', 'Smartphone polyvalent avec quadruple capteur photo et grand écran FHD+.', '[{"k":"Écran","v":"6,67\" FHD+"},{"k":"Mémoire","v":"4 Go RAM"},{"k":"Stockage","v":"128 Go"},{"k":"Caméra","v":"Quadruple 48 MP"}]'::jsonb),
  ('p123', 43, 'Huawei P30 Pro', 'Téléphones & Tablettes', 235000, 5, 'NGS-6022', '/products/huawei-p30-pro.jpg', 'Haut de gamme photo signé Leica, écran OLED incurvé, reconnaissance faciale.', '[{"k":"Écran","v":"6,47\" OLED incurvé"},{"k":"Mémoire","v":"8 Go RAM"},{"k":"Stockage","v":"128 Go"},{"k":"Caméra","v":"Quadruple Leica"}]'::jsonb),
  ('p124', 44, 'Honor X', 'Téléphones & Tablettes', 108000, 10, 'NGS-6023', '/products/honor-x-vert.jpg', 'Smartphone accessible avec caméra assistée par IA, écran HD+ confortable.', '[{"k":"Écran","v":"6,56\" HD+"},{"k":"Mémoire","v":"4 Go RAM"},{"k":"Stockage","v":"128 Go"},{"k":"Caméra","v":"Assistée IA"}]'::jsonb),
  ('p125', 45, 'Honor X7b', 'Téléphones & Tablettes', 135000, 9, 'NGS-6024', '/products/honor-x7b.jpg', 'Grand capteur photo 108 MP, écran FHD+ 6,7 pouces, autonomie confortable.', '[{"k":"Écran","v":"6,7\" FHD+"},{"k":"Mémoire","v":"8 Go RAM"},{"k":"Stockage","v":"256 Go"},{"k":"Caméra","v":"108 MP"}]'::jsonb),
  ('p126', 46, 'Infinix Hot 50', 'Téléphones & Tablettes', 92000, 12, 'NGS-6025', '/products/infinix-hot-50.jpg', 'Bon rapport autonomie/prix, charge rapide 18 W, caméra 50 MP.', '[{"k":"Mémoire","v":"8 Go RAM"},{"k":"Stockage","v":"128 Go"},{"k":"Batterie","v":"5000 mAh, charge 18 W"},{"k":"Caméra","v":"50 MP"}]'::jsonb),
  ('p127', 47, 'Redmi (série verte)', 'Téléphones & Tablettes', 128000, 10, 'NGS-6026', '/products/redmi-vert.jpg', 'Smartphone Redmi polyvalent, module photo quadruple, grand écran.', '[{"k":"Écran","v":"6,7\""},{"k":"Mémoire","v":"6 Go RAM"},{"k":"Stockage","v":"128 Go"},{"k":"Caméra","v":"Quadruple capteur"}]'::jsonb),
  ('p128', 48, 'Redmi Note 13', 'Téléphones & Tablettes', 155000, 9, 'NGS-6027', '/products/redmi-note-13.jpg', 'Écran AMOLED fluide et capteur photo 108 MP, très bon rapport qualité-prix.', '[{"k":"Écran","v":"6,67\" AMOLED"},{"k":"Mémoire","v":"8 Go RAM"},{"k":"Stockage","v":"128 Go"},{"k":"Caméra","v":"108 MP"}]'::jsonb),
  ('p129', 49, 'Samsung Galaxy A16', 'Téléphones & Tablettes', 165000, 10, 'NGS-6028', '/products/samsung-galaxy-a16.jpg', 'Écran Super AMOLED confortable, finition métallique, pour un usage quotidien fluide.', '[{"k":"Écran","v":"6,7\" Super AMOLED"},{"k":"Mémoire","v":"4 Go RAM"},{"k":"Stockage","v":"128 Go"}]'::jsonb),
  ('p130', 50, 'Tecno Spark 30c', 'Téléphones & Tablettes', 98000, 12, 'NGS-6029', '/products/tecno-spark-30c.jpg', 'Charge rapide et grand écran 6,67 pouces, caméra 50 MP pour un smartphone abordable.', '[{"k":"Écran","v":"6,67\""},{"k":"Mémoire","v":"8 Go RAM (+12 Go étendue)"},{"k":"Stockage","v":"128 Go"},{"k":"Batterie","v":"5000 mAh, charge rapide"}]'::jsonb),
  ('p131', 51, 'Tecno Spark (bleu nuit)', 'Téléphones & Tablettes', 88000, 12, 'NGS-6030', '/products/tecno-spark-bleu.jpg', 'Version économique de la gamme Spark, finition bleu nuit, pour un premier smartphone.', '[{"k":"Écran","v":"6,6\""},{"k":"Mémoire","v":"4 Go RAM"},{"k":"Stockage","v":"128 Go"},{"k":"Caméra","v":"Double capteur"}]'::jsonb),
  ('p132', 52, 'Tecno Camon (teal)', 'Téléphones & Tablettes', 175000, 7, 'NGS-6031', '/products/tecno-camon-teal.jpg', 'Dos incurvé et finition teal élégante, écran AMOLED, module photo triple 64 MP.', '[{"k":"Écran","v":"6,7\" AMOLED incurvé"},{"k":"Mémoire","v":"8 Go RAM"},{"k":"Stockage","v":"256 Go"},{"k":"Caméra","v":"Triple 64 MP"}]'::jsonb),
  ('p13', 53, 'Réfrigérateur Table-Top Hisense 120 L', 'Électroménager', 165000, 5, 'NGS-7002', '/products/refrigerateur-hisense-120l.jpg', 'Réfrigérateur compact pour bureau ou petite cuisine, faible consommation, compartiment congélateur intégré.', '[{"k":"Capacité","v":"120 L"},{"k":"Classe énergétique","v":"A+"},{"k":"Type","v":"Table-top"}]'::jsonb),
  ('p14', 54, 'Climatiseur Split Inverter 1,5 CV', 'Électroménager', 285000, 3, 'NGS-7020', '/products/climatiseur-split-inverter-1-5cv.jpg', 'Climatiseur split inverter silencieux pour bureau ou salle serveur, installation incluse à Abidjan.', '[{"k":"Puissance","v":"1,5 CV"},{"k":"Technologie","v":"Inverter"},{"k":"Gaz réfrigérant","v":"R32"}]'::jsonb),
  ('p15', 55, 'Manette sans fil PC/Console', 'Gaming', 22000, 16, 'NGS-8003', '/products/manette-sans-fil-pc-console.jpg', 'Manette sans fil compatible PC et consoles, autonomie 20 h, vibration double moteur.', '[{"k":"Connexion","v":"Bluetooth + USB"},{"k":"Autonomie","v":"20 h"},{"k":"Compatibilité","v":"PC / Android / Consoles"}]'::jsonb),
  ('p16', 56, 'Casque Gaming RGB filaire', 'Gaming', 18000, 10, 'NGS-8021', '/products/casque-gaming-rgb.jpg', 'Casque gaming avec micro amovible, son surround virtuel 7.1, éclairage RGB.', '[{"k":"Son","v":"Surround 7.1 virtuel"},{"k":"Micro","v":"Amovible"},{"k":"Connexion","v":"USB / Jack 3,5 mm"}]'::jsonb),
  ('p17', 57, 'TV LED 43" Full HD', 'TV & Audio', 175000, 6, 'NGS-9101', '/products/tv-led-43-fullhd.jpg', 'Téléviseur LED 43 pouces Full HD, idéal salle d''attente ou accueil boutique, ports HDMI et USB multiples.', '[{"k":"Taille","v":"43\""},{"k":"Résolution","v":"Full HD 1920×1080"},{"k":"Ports","v":"3× HDMI, 2× USB"}]'::jsonb),
  ('p18', 58, 'Barre de son Bluetooth 2.1', 'TV & Audio', 45000, 9, 'NGS-9115', '/products/barre-son-bluetooth.jpg', 'Barre de son compacte avec caisson de basses, connexion Bluetooth et optique, idéale salle de réunion.', '[{"k":"Canaux","v":"2.1"},{"k":"Connexion","v":"Bluetooth / Optique / AUX"},{"k":"Puissance","v":"60 W RMS"}]'::jsonb),
  ('p19', 59, 'HP ProDesk 400 G4 + écran 20"', 'PC Bureaux', 295000, 6, 'NGS-2211', '/products/hp-prodesk-400g4.jpg', 'Pack complet unité centrale + écran HP, prêt à brancher pour un poste bureautique ou comptabilité.', '[{"k":"Processeur","v":"Intel Core i5-7500"},{"k":"Mémoire","v":"8 Go DDR4"},{"k":"Stockage","v":"SSD 256 Go"},{"k":"Écran","v":"20\" HP inclus"}]'::jsonb),
  ('p20', 60, 'HP Pro Tower 290 G9 + écran 24"', 'PC Bureaux', 385000, 4, 'NGS-2212', '/products/hp-pro-tower-290.jpg', 'Modèle récent, châssis compact, idéal pour un remplacement de parc avec écran Full HD 24 pouces inclus.', '[{"k":"Processeur","v":"Intel Core i5-12500"},{"k":"Mémoire","v":"8 Go DDR4"},{"k":"Stockage","v":"SSD NVMe 512 Go"},{"k":"Écran","v":"24\" HP inclus"}]'::jsonb),
  ('p21', 61, 'HP ProDesk 400 G2 + écran 19"', 'PC Bureaux', 245000, 5, 'NGS-2213', '/products/hp-prodesk-400g2.jpg', 'Pack économique reconditionné atelier, testé et garanti, pour poste d''accueil ou de saisie.', '[{"k":"Processeur","v":"Intel Core i5-6500"},{"k":"Mémoire","v":"8 Go DDR4"},{"k":"Stockage","v":"HDD 500 Go"},{"k":"Écran","v":"19\" HP inclus"}]'::jsonb),
  ('p22', 62, 'HP ProDesk 400 G5 + écran HP V214a', 'PC Bureaux', 275000, 7, 'NGS-2214', '/products/hp-prodesk-v214a.jpg', 'Format compact avec écran V214a 20 pouces, bon rapport qualité-prix pour un poste bureautique standard.', '[{"k":"Processeur","v":"Intel Core i5-9500"},{"k":"Mémoire","v":"8 Go DDR4"},{"k":"Stockage","v":"SSD 256 Go"},{"k":"Écran","v":"20\" HP V214a inclus"}]'::jsonb),
  ('p23', 63, 'Dell OptiPlex 3080 + écran + clavier/souris', 'PC Bureaux', 320000, 6, 'NGS-2215', '/products/dell-optiplex-3080-kit.jpg', 'Pack complet Dell prêt à l''emploi : unité centrale, écran, clavier et souris filaires inclus.', '[{"k":"Processeur","v":"Intel Core i5-10500"},{"k":"Mémoire","v":"8 Go DDR4"},{"k":"Stockage","v":"SSD 256 Go"},{"k":"Accessoires","v":"Écran + clavier/souris inclus"}]'::jsonb),
  ('p24', 64, 'HP Desktop Pro + écran 21,5"', 'PC Bureaux', 305000, 5, 'NGS-2216', '/products/hp-desktop-pro.jpg', 'Configuration équilibrée pour la gestion commerciale et la bureautique multi-fenêtres.', '[{"k":"Processeur","v":"Intel Core i5-10500"},{"k":"Mémoire","v":"8 Go DDR4"},{"k":"Stockage","v":"SSD 256 Go"},{"k":"Écran","v":"21,5\" HP inclus"}]'::jsonb),
  ('p25', 65, 'HP All-in-One 22 pouces', 'PC Bureaux', 265000, 4, 'NGS-2217', '/products/hp-aio-22.jpg', 'Tout-en-un compact, clavier et souris inclus, encombrement réduit pour un poste d''accueil.', '[{"k":"Processeur","v":"Intel Core i3-10110U"},{"k":"Mémoire","v":"4 Go DDR4"},{"k":"Stockage","v":"HDD 1 To"},{"k":"Écran","v":"21,5\" Full HD intégré"}]'::jsonb),
  ('p26', 66, 'HP All-in-One 24 pouces', 'PC Bureaux', 425000, 3, 'NGS-2218', '/products/hp-aio-24.jpg', 'Grand écran intégré, design épuré, clavier et souris sans fil inclus pour un bureau de direction.', '[{"k":"Processeur","v":"Intel Core i5-1235U"},{"k":"Mémoire","v":"8 Go DDR4"},{"k":"Stockage","v":"SSD 512 Go"},{"k":"Écran","v":"23,8\" Full HD intégré"}]'::jsonb),
  ('p27', 67, 'Dell OptiPlex 3080 (unité seule)', 'PC Bureaux', 245000, 8, 'NGS-2219', '/products/dell-optiplex-3080.jpg', 'Unité centrale seule, format tour compacte, connectique complète en façade et à l''arrière.', '[{"k":"Processeur","v":"Intel Core i5-10500"},{"k":"Mémoire","v":"8 Go DDR4"},{"k":"Stockage","v":"SSD 256 Go"},{"k":"Format","v":"Tour compacte"}]'::jsonb),
  ('p28', 68, 'Lenovo V50t + écran ThinkVision 21,5"', 'PC Bureaux', 235000, 9, 'NGS-2220', '/products/lenovo-v50t.jpg', 'Pack Lenovo complet avec écran, clavier et souris, entrée de gamme fiable pour la bureautique courante.', '[{"k":"Processeur","v":"Intel Core i3"},{"k":"Mémoire","v":"4 Go DDR4"},{"k":"Stockage","v":"HDD 1 To"},{"k":"Écran","v":"21,5\" ThinkVision inclus"}]'::jsonb),
  ('p29', 69, 'Dell Latitude 5440', 'PC Portables', 620000, 5, 'NGS-1042', '/products/dell-latitude-5440.jpg', 'Ultrabook professionnel 14 pouces, châssis renforcé, webcam avec cache confidentialité, pour cadres en déplacement.', '[{"k":"Processeur","v":"Intel Core i7"},{"k":"Mémoire","v":"16 Go"},{"k":"Stockage","v":"SSD NVMe 512 Go"},{"k":"Écran","v":"14\" Full HD"}]'::jsonb),
  ('p30', 70, 'PC Portable Gaming MSI Core i7', 'PC Portables', 950000, 3, 'NGS-1043', '/products/msi-gaming-i7.jpg', 'Machine gaming 15,6 pouces, clavier rétroéclairé RGB, carte graphique dédiée pour le jeu et la création.', '[{"k":"Processeur","v":"Intel Core i7"},{"k":"Carte graphique","v":"GPU dédiée RTX"},{"k":"Mémoire","v":"16 Go"},{"k":"Stockage","v":"SSD NVMe 512 Go"}]'::jsonb),
  ('p31', 71, 'Lenovo ThinkPad E14 Gen 4 — 16 Go', 'PC Portables', 580000, 6, 'NGS-1044', '/products/lenovo-thinkpad-e14-1.jpg', 'ThinkPad professionnel 14 pouces sous Windows 11, clavier référence, châssis résistant aux chocs.', '[{"k":"Processeur","v":"Intel Core i7"},{"k":"Mémoire","v":"16 Go"},{"k":"Stockage","v":"SSD 512 Go"},{"k":"Écran","v":"14\" WUXGA"}]'::jsonb),
  ('p32', 72, 'Lenovo ThinkPad E14 Gen 4 — 32 Go', 'PC Portables', 680000, 4, 'NGS-1045', '/products/lenovo-thinkpad-e14-2.jpg', 'Même châssis ThinkPad E14, configuration renforcée en mémoire pour la conception et le multitâche intensif.', '[{"k":"Processeur","v":"Intel Core i7"},{"k":"Mémoire","v":"32 Go"},{"k":"Stockage","v":"SSD 1 To"},{"k":"Écran","v":"14\" WUXGA"}]'::jsonb),
  ('p33', 73, 'HP 15 Core i7 13e génération', 'PC Portables', 545000, 6, 'NGS-1046', '/products/hp-i7-13th.jpg', 'Portable 15,6 pouces récent, processeur 13e génération, idéal pour la bureautique avancée et le multitâche.', '[{"k":"Processeur","v":"Intel Core i7-1355U (13e gén.)"},{"k":"Mémoire","v":"8 Go"},{"k":"Stockage","v":"SSD 512 Go"},{"k":"Écran","v":"15,6\" Full HD"}]'::jsonb),
  ('p34', 74, 'HP 15 Core i7', 'PC Portables', 560000, 4, 'NGS-1047', '/products/hp-i7-silver.jpg', 'Finition argentée, grand écran 15,6 pouces, bon compromis puissance et autonomie pour un usage quotidien.', '[{"k":"Processeur","v":"Intel Core i7"},{"k":"Mémoire","v":"16 Go"},{"k":"Stockage","v":"SSD 512 Go"},{"k":"Écran","v":"15,6\" Full HD"}]'::jsonb),
  ('p35', 75, 'HP Pavilion 15 Core i7', 'PC Portables', 575000, 5, 'NGS-1048', '/products/hp-pavilion-i7.jpg', 'Châssis aluminium brossé, gabarit 15,6 pouces, adapté à la bureautique et à un usage créatif léger.', '[{"k":"Processeur","v":"Intel Core i7"},{"k":"Mémoire","v":"16 Go"},{"k":"Stockage","v":"SSD 512 Go"},{"k":"Écran","v":"15,6\" Full HD"}]'::jsonb),
  ('p36', 76, 'HP Envy x360 Core i5 convertible', 'PC Portables', 495000, 4, 'NGS-1049', '/products/hp-envy-x360-i5.jpg', 'Convertible tactile 360°, se transforme en tablette pour la prise de notes ou la présentation client.', '[{"k":"Processeur","v":"Intel Core i5"},{"k":"Mémoire","v":"8 Go"},{"k":"Stockage","v":"SSD 512 Go"},{"k":"Écran","v":"13,3\" tactile convertible"}]'::jsonb),
  ('p37', 77, 'HP 14 Core i5', 'PC Portables', 420000, 7, 'NGS-1050', '/products/hp-14-i5.jpg', 'Format compact 14 pouces, léger à transporter, pour les déplacements fréquents en clientèle.', '[{"k":"Processeur","v":"Intel Core i5"},{"k":"Mémoire","v":"8 Go"},{"k":"Stockage","v":"SSD 256 Go"},{"k":"Écran","v":"14\" HD"}]'::jsonb),
  ('p38', 78, 'Lenovo ThinkPad E14 Gen 5 Core i5', 'PC Portables', 465000, 6, 'NGS-1051', '/products/lenovo-thinkpad-e14gen5-i5.jpg', 'ThinkPad Gen 5 avec port USB-C, caméra HD 720p et dalle IPS, sous Windows 11 Pro.', '[{"k":"Processeur","v":"Intel Core i5-1355U"},{"k":"Mémoire","v":"8 Go"},{"k":"Stockage","v":"SSD 512 Go"},{"k":"Écran","v":"14\" IPS WUXGA"}]'::jsonb),
  ('p39', 79, 'HP 15 Core i5', 'PC Portables', 410000, 5, 'NGS-1052', '/products/hp-15-i5.jpg', 'Modèle polyvalent 15,6 pouces pour la bureautique courante, navigation et outils de gestion.', '[{"k":"Processeur","v":"Intel Core i5"},{"k":"Mémoire","v":"8 Go"},{"k":"Stockage","v":"SSD 256 Go"},{"k":"Écran","v":"15,6\" Full HD"}]'::jsonb),
  ('p40', 80, 'HP 15 Core i5 (gris)', 'PC Portables', 415000, 5, 'NGS-1053', '/products/hp-15-i5-gris.jpg', 'Même gamme HP 15 en finition gris, stockage SSD plus généreux pour vos fichiers et logiciels métier.', '[{"k":"Processeur","v":"Intel Core i5"},{"k":"Mémoire","v":"8 Go"},{"k":"Stockage","v":"SSD 512 Go"},{"k":"Écran","v":"15,6\" Full HD"}]'::jsonb),
  ('p41', 81, 'HP 15 Core i3 (noir)', 'PC Portables', 345000, 8, 'NGS-1054', '/products/hp-i3-noir.jpg', 'Entrée de gamme fiable pour la bureautique de base, navigation web et messagerie.', '[{"k":"Processeur","v":"Intel Core i3"},{"k":"Mémoire","v":"8 Go"},{"k":"Stockage","v":"SSD 512 Go"},{"k":"Écran","v":"15,6\" HD"}]'::jsonb),
  ('p42', 82, 'HP 15 Core i3 (argent)', 'PC Portables', 340000, 8, 'NGS-1055', '/products/hp-i3-argent.jpg', 'Même configuration que la version noire, finition argentée, pour poste d''accueil ou de saisie.', '[{"k":"Processeur","v":"Intel Core i3"},{"k":"Mémoire","v":"8 Go"},{"k":"Stockage","v":"SSD 512 Go"},{"k":"Écran","v":"15,6\" HD"}]'::jsonb),
  ('p43', 83, 'ASUS Vivobook 15 Core i3', 'PC Portables', 335000, 9, 'NGS-1056', '/products/asus-vivobook-i3.jpg', 'Châssis fin et léger, écran NanoEdge, bon choix économique pour un usage bureautique quotidien.', '[{"k":"Processeur","v":"Intel Core i3"},{"k":"Mémoire","v":"8 Go"},{"k":"Stockage","v":"SSD 512 Go"},{"k":"Écran","v":"15,6\" Full HD"}]'::jsonb),
  ('p44', 84, 'Lenovo IdeaPad Ryzen 3', 'PC Portables', 295000, 10, 'NGS-1057', '/products/lenovo-ideapad-ryzen3.jpg', 'Alternative AMD économique avec graphiques Radeon intégrés, pour la bureautique et le streaming vidéo.', '[{"k":"Processeur","v":"AMD Ryzen 3"},{"k":"Graphiques","v":"AMD Radeon intégré"},{"k":"Mémoire","v":"8 Go"},{"k":"Stockage","v":"SSD 256 Go"}]'::jsonb),
  ('p45', 85, 'HP 15 entrée de gamme', 'PC Portables', 285000, 10, 'NGS-1058', '/products/hp-15-entree-gamme.jpg', 'Le modèle le plus accessible du catalogue, pour un premier équipement ou un poste de secours.', '[{"k":"Processeur","v":"Intel Core i3"},{"k":"Mémoire","v":"4 Go"},{"k":"Stockage","v":"HDD 500 Go"},{"k":"Écran","v":"15,6\" HD"}]'::jsonb),
  ('p46', 86, 'Lenovo V15', 'PC Portables', 245000, 9, 'NGS-1059', '/products/lenovo-v15.jpg', 'Portable Lenovo robuste et économique, grande capacité de stockage pour l''archivage local.', '[{"k":"Processeur","v":"Intel Core i3"},{"k":"Mémoire","v":"4 Go"},{"k":"Stockage","v":"HDD 1 To"},{"k":"Écran","v":"15,6\" HD"}]'::jsonb),
  ('p47', 87, 'HP 15 — garantie atelier 12 mois', 'PC Portables', 300000, 8, 'NGS-1060', '/products/hp-15-garantie.jpg', 'Portable HP 15 pouces vendu avec garantie atelier NG-Shop 12 mois incluse, contrôlé avant livraison.', '[{"k":"Processeur","v":"Intel Core i5"},{"k":"Mémoire","v":"8 Go"},{"k":"Stockage","v":"SSD 256 Go"},{"k":"Garantie","v":"12 mois atelier NG-Shop"}]'::jsonb),
  ('p48', 88, 'Souris Bluetooth & sans fil HP W10', 'Composantes', 15000, 20, 'NGS-3341', '/products/mouse-hp-w10.png', 'Souris double mode Bluetooth et récepteur 2,4 GHz, rétroéclairage RGB, silencieuse au clic.', '[{"k":"Connexion","v":"Bluetooth + récepteur 2,4 GHz"},{"k":"Boutons","v":"4"},{"k":"Rétroéclairage","v":"RGB"}]'::jsonb),
  ('p49', 89, 'Clé USB SanDisk Cruzer Blade 16 Go', 'Composantes', 6000, 30, 'NGS-3342', '/products/usb-sandisk-16go.jpg', 'Clé USB 2.0 compacte et fiable pour le transfert de documents et de sauvegardes légères.', '[{"k":"Capacité","v":"16 Go"},{"k":"Interface","v":"USB 2.0"}]'::jsonb),
  ('p50', 90, 'Clé USB SanDisk Cruzer Blade 64 Go', 'Composantes', 14000, 25, 'NGS-3343', '/products/usb-sandisk-64go.jpg', 'Version grande capacité de la Cruzer Blade, pour stocker documents, photos et installateurs.', '[{"k":"Capacité","v":"64 Go"},{"k":"Interface","v":"USB 2.0"}]'::jsonb),
  ('p51', 91, 'Mémoire DDR4 8 Go SO-DIMM Crucial', 'Composantes', 32000, 18, 'NGS-3344', '/products/ram-crucial-sodimm.jpg', 'Barrette mémoire pour PC portable, upgrade simple pour fluidifier un poste ralenti.', '[{"k":"Capacité","v":"8 Go"},{"k":"Format","v":"SO-DIMM (portable)"},{"k":"Type","v":"DDR4"}]'::jsonb),
  ('p52', 92, 'SSD M.2 PCIe Hikvision Desire 256 Go', 'Composantes', 28000, 15, 'NGS-3345', '/products/ssd-m2-hikvision.jpg', 'SSD interne format M.2 PCIe, forte amélioration des temps de démarrage et de chargement.', '[{"k":"Capacité","v":"256 Go"},{"k":"Interface","v":"M.2 PCIe"}]'::jsonb),
  ('p53', 93, 'SSD M.2 Target 256 Go', 'Composantes', 26000, 15, 'NGS-3346', '/products/ssd-m2-target.jpg', 'SSD M.2 économique pour remplacer un disque dur mécanique et accélérer le poste.', '[{"k":"Capacité","v":"256 Go"},{"k":"Interface","v":"M.2"}]'::jsonb),
  ('p54', 94, 'Mémoire DDR3 8 Go SO-DIMM Sesol', 'Composantes', 18000, 20, 'NGS-3347', '/products/ram-sesol-ddr3-sodimm.jpg', 'Barrette DDR3 1600 MHz pour portables plus anciens, compatible avec la majorité des châssis DDR3.', '[{"k":"Capacité","v":"8 Go"},{"k":"Fréquence","v":"1600 MHz"},{"k":"Format","v":"SO-DIMM (portable)"}]'::jsonb),
  ('p55', 95, 'Mémoire DDR4 8 Go DIMM Crucial', 'Composantes', 27000, 20, 'NGS-3348', '/products/ram-crucial-dimm.jpg', 'Barrette mémoire pour PC de bureau, upgrade fiable pour la bureautique multi-fenêtres.', '[{"k":"Capacité","v":"8 Go"},{"k":"Format","v":"DIMM (bureau)"},{"k":"Type","v":"DDR4"}]'::jsonb),
  ('p56', 96, 'SSD SATA 2,5" Lexar 256 Go', 'Composantes', 25000, 15, 'NGS-3349', '/products/ssd-sata-lexar.jpg', 'SSD SATA compatible avec la plupart des PC portables et bureaux équipés d''une baie 2,5 pouces.', '[{"k":"Capacité","v":"256 Go"},{"k":"Interface","v":"SATA III"}]'::jsonb),
  ('p57', 97, 'SSD SATA 2,5" Ceamere 256 Go', 'Composantes', 22000, 15, 'NGS-3350', '/products/ssd-sata-ceamere.jpg', 'SSD SATA économique pour remplacer un disque dur mécanique et gagner en réactivité.', '[{"k":"Capacité","v":"256 Go"},{"k":"Interface","v":"SATA III"}]'::jsonb),
  ('p58', 98, 'Chargeur secteur Samsung 40W', 'Composantes', 9000, 25, 'NGS-3351', '/products/chargeur-samsung.jpg', 'Chargeur compatible portables et tablettes Samsung, embouts 3,0 mm / 1,1 mm.', '[{"k":"Puissance","v":"40 W"},{"k":"Embout","v":"3,0 mm / 1,1 mm"}]'::jsonb),
  ('p59', 99, 'Chargeur MacBook 45W MagSafe 2', 'Composantes', 18000, 15, 'NGS-3352', '/products/chargeur-macbook-45w.jpg', 'Chargeur compatible MacBook Air à connecteur MagSafe 2 (T-tip), prise EU incluse.', '[{"k":"Puissance","v":"45 W"},{"k":"Connecteur","v":"MagSafe 2 (T-tip)"}]'::jsonb),
  ('p60', 100, 'Chargeur HP USB-C 65W', 'Composantes', 14000, 20, 'NGS-3353', '/products/chargeur-hp-usbc.jpg', 'Chargeur USB-C compatible portables HP récents, câble renforcé avec attache velcro.', '[{"k":"Puissance","v":"65 W"},{"k":"Connecteur","v":"USB-C"}]'::jsonb),
  ('p61', 101, 'Chargeur Lenovo USB-C 65W', 'Composantes', 14000, 20, 'NGS-3354', '/products/chargeur-lenovo-usbc.jpg', 'Chargeur USB-C compatible ThinkPad et IdeaPad récents.', '[{"k":"Puissance","v":"65 W"},{"k":"Connecteur","v":"USB-C"}]'::jsonb),
  ('p62', 102, 'Chargeur Dell embout rond 90W', 'Composantes', 13000, 20, 'NGS-3355', '/products/chargeur-dell-barrel.jpg', 'Chargeur compatible gamme Dell Latitude et Inspiron à embout rond classique.', '[{"k":"Puissance","v":"90 W"},{"k":"Connecteur","v":"Embout rond"}]'::jsonb),
  ('p63', 103, 'Chargeur Lenovo embout carré 65W', 'Composantes', 12000, 18, 'NGS-3356', '/products/chargeur-lenovo-slim.jpg', 'Chargeur compatible ThinkPad à embout carré (slim tip), format compact.', '[{"k":"Puissance","v":"65 W"},{"k":"Connecteur","v":"Embout carré slim"}]'::jsonb),
  ('p64', 104, 'Chargeur Dell USB-C 65W', 'Composantes', 13500, 18, 'NGS-3357', '/products/chargeur-dell-usbc.jpg', 'Chargeur USB-C compatible gamme Dell Latitude et XPS récente.', '[{"k":"Puissance","v":"65 W"},{"k":"Connecteur","v":"USB-C"}]'::jsonb),
  ('p65', 105, 'Chargeur Dell 65W embout rond', 'Composantes', 11500, 20, 'NGS-3358', '/products/chargeur-dell-65w.jpg', 'Chargeur compatible gamme Dell Inspiron et Vostro, câble avec attache velcro.', '[{"k":"Puissance","v":"65 W"},{"k":"Connecteur","v":"Embout rond"}]'::jsonb),
  ('p66', 106, 'Chargeur Acer 65W', 'Composantes', 10500, 18, 'NGS-3359', '/products/chargeur-acer.jpg', 'Chargeur compatible gamme Acer Aspire et TravelMate, embout jaune.', '[{"k":"Puissance","v":"65 W"},{"k":"Connecteur","v":"Embout rond jaune"}]'::jsonb),
  ('p67', 107, 'Chargeur HP embout large 65W', 'Composantes', 11000, 18, 'NGS-3360', '/products/chargeur-hp-rond.jpg', 'Chargeur compatible anciens portables HP/Compaq à gros embout rond, adaptateur inclus.', '[{"k":"Puissance","v":"65 W"},{"k":"Connecteur","v":"Embout rond large"}]'::jsonb),
  ('p68', 108, 'Chargeur Lenovo embout carré jaune 65W', 'Composantes', 12000, 18, 'NGS-3361', '/products/chargeur-lenovo-carre.jpg', 'Chargeur compatible ThinkPad série récente à broche carrée jaune.', '[{"k":"Puissance","v":"65 W"},{"k":"Connecteur","v":"Broche carrée jaune"}]'::jsonb),
  ('p69', 109, 'Chargeur ASUS 65W', 'Composantes', 11500, 18, 'NGS-3362', '/products/chargeur-asus.jpg', 'Chargeur compatible gamme ASUS Vivobook et Zenbook, boîtier compact.', '[{"k":"Puissance","v":"65 W"},{"k":"Connecteur","v":"Embout rond"}]'::jsonb),
  ('p70', 110, 'Chargeur HP embout bleu 65W', 'Composantes', 11000, 20, 'NGS-3363', '/products/chargeur-hp-bleu.jpg', 'Chargeur compatible gamme HP Pavilion et EliteBook à embout bleu "smart pin".', '[{"k":"Puissance","v":"65 W"},{"k":"Connecteur","v":"Embout bleu"}]'::jsonb),
  ('p71', 111, 'Chargeur Lenovo compact 45W', 'Composantes', 10500, 18, 'NGS-3364', '/products/chargeur-lenovo-compact.jpg', 'Chargeur compact compatible IdeaPad, boîtier carré avec prise EU intégrée.', '[{"k":"Puissance","v":"45 W"},{"k":"Connecteur","v":"Embout rond"}]'::jsonb),
  ('p72', 112, 'Casque Bluetooth pliable P47', 'Composantes', 12000, 20, 'NGS-3365', '/products/casque-p47-bluetooth.jpg', 'Casque sans fil pliable, commandes tactiles sur l''oreillette, autonomie prolongée.', '[{"k":"Connexion","v":"Bluetooth 4.2"},{"k":"Format","v":"Pliable, arceau réglable"}]'::jsonb),
  ('p73', 113, 'Casque circum-aural sans fil Studio Max', 'Composantes', 45000, 8, 'NGS-3366', '/products/casque-studio-max.jpg', 'Casque premium circum-aural, coussinets mémoire de forme, idéal appels et musique.', '[{"k":"Connexion","v":"Bluetooth"},{"k":"Format","v":"Circum-aural"}]'::jsonb),
  ('p74', 114, 'Adaptateur USB 3.0 vers Ethernet Gigabit', 'Réseaux', 8000, 20, 'NGS-3367', '/products/adaptateur-usb-ethernet.jpg', 'Ajoute un port réseau filaire Gigabit à un portable qui n''en dispose pas.', '[{"k":"Interface","v":"USB 3.0"},{"k":"Réseau","v":"Gigabit Ethernet"}]'::jsonb),
  ('p75', 115, 'Hub USB-C 6-en-1 (HDMI, PD, SD, TF)', 'Composantes', 15000, 15, 'NGS-3368', '/products/hub-usbc-6in1.jpg', 'Station compacte pour étendre un portable USB-C : HDMI, charge PD, USB-A et lecteur de cartes.', '[{"k":"Ports","v":"HDMI, 2× USB-A, PD, SD, microSD"}]'::jsonb),
  ('p76', 116, 'Clavier + souris sans fil Logitech MK235', 'Composantes', 22000, 12, 'NGS-3369', '/products/clavier-souris-logitech-mk235.jpg', 'Pack clavier et souris sans fil, récepteur unifié, autonomie longue durée.', '[{"k":"Connexion","v":"Sans fil 2,4 GHz"},{"k":"Contenu","v":"Clavier + souris"}]'::jsonb),
  ('p77', 117, 'Clavier silicone flexible USB', 'Composantes', 9000, 15, 'NGS-3370', '/products/clavier-silicone-flexible.jpg', 'Clavier souple et étanche, s''enroule pour le transport, idéal environnement atelier.', '[{"k":"Connexion","v":"USB filaire"},{"k":"Matériau","v":"Silicone souple"}]'::jsonb),
  ('p78', 118, 'Souris sans fil HP 510A', 'Composantes', 8000, 20, 'NGS-3371', '/products/souris-hp-510a.jpg', 'Souris sans fil compacte avec récepteur USB, précision fiable pour un usage bureautique.', '[{"k":"Connexion","v":"Sans fil 2,4 GHz"},{"k":"Boutons","v":"3"}]'::jsonb),
  ('p79', 119, 'Clavier filaire HP K1600', 'Composantes', 10000, 20, 'NGS-3372', '/products/clavier-hp-k1600.jpg', 'Clavier filaire complet avec pavé numérique, disposition standard, connexion USB.', '[{"k":"Connexion","v":"USB filaire"},{"k":"Format","v":"Complet avec pavé numérique"}]'::jsonb),
  ('p80', 120, 'Souris filaire USB basique', 'Composantes', 3500, 30, 'NGS-3373', '/products/souris-usb-basique.jpg', 'Souris filaire d''appoint économique, idéale en dépannage ou poste secondaire.', '[{"k":"Connexion","v":"USB filaire"},{"k":"Boutons","v":"3"}]'::jsonb),
  ('p81', 121, 'Souris sans fil HP S1000', 'Composantes', 9500, 20, 'NGS-3374', '/products/souris-hp-s1000.jpg', 'Souris sans fil silencieuse, molette de défilement précise, format compact.', '[{"k":"Connexion","v":"Sans fil 2,4 GHz"},{"k":"Boutons","v":"3"}]'::jsonb),
  ('p82', 122, 'Batterie compatible Toshiba Satellite', 'Composantes', 20000, 10, 'NGS-3375', '/products/batterie-toshiba.jpg', 'Batterie de remplacement compatible gamme Toshiba Satellite, 6 cellules.', '[{"k":"Cellules","v":"6"},{"k":"Compatibilité","v":"Toshiba Satellite"}]'::jsonb),
  ('p83', 123, 'Batterie compatible HP longue durée', 'Composantes', 24000, 10, 'NGS-3376', '/products/batterie-hp-longue.jpg', 'Batterie longue autonomie compatible portables HP, format fin 8 cellules.', '[{"k":"Cellules","v":"8"},{"k":"Compatibilité","v":"HP"}]'::jsonb),
  ('p84', 124, 'Batterie compatible Acer Aspire One', 'Composantes', 18000, 10, 'NGS-3377', '/products/batterie-acer.jpg', 'Batterie de remplacement compatible gamme Acer Aspire One, 6 cellules.', '[{"k":"Cellules","v":"6"},{"k":"Compatibilité","v":"Acer Aspire One"}]'::jsonb),
  ('p85', 125, 'Batterie compatible HP ProBook (4 cellules)', 'Composantes', 16000, 12, 'NGS-3378', '/products/batterie-hp-probook-4c.jpg', 'Batterie de remplacement compatible gamme HP ProBook, format compact 4 cellules.', '[{"k":"Cellules","v":"4"},{"k":"Compatibilité","v":"HP ProBook"}]'::jsonb),
  ('p86', 126, 'Batterie compatible HP Pavilion', 'Composantes', 19000, 12, 'NGS-3379', '/products/batterie-hp-pavilion.jpg', 'Batterie de remplacement compatible gamme HP Pavilion / Compaq, 6 cellules.', '[{"k":"Cellules","v":"6"},{"k":"Compatibilité","v":"HP Pavilion / Compaq"}]'::jsonb),
  ('p87', 127, 'Batterie compatible HP EliteBook (interne)', 'Composantes', 22000, 8, 'NGS-3380', '/products/batterie-hp-elitebook.jpg', 'Batterie interne fine compatible gamme HP EliteBook, pose atelier recommandée.', '[{"k":"Type","v":"Interne"},{"k":"Compatibilité","v":"HP EliteBook"}]'::jsonb),
  ('p88', 128, 'Batterie compatible Lenovo ThinkPad SL/L', 'Composantes', 21000, 8, 'NGS-3381', '/products/batterie-lenovo-thinkpad.jpg', 'Batterie de remplacement compatible séries ThinkPad SL et L, bonne autonomie.', '[{"k":"Cellules","v":"6"},{"k":"Compatibilité","v":"Lenovo ThinkPad SL/L"}]'::jsonb),
  ('p89', 129, 'Batterie compatible HP ProBook 4x30', 'Composantes', 17000, 10, 'NGS-3382', '/products/batterie-hp-probook-4x30.jpg', 'Batterie de remplacement compatible série HP ProBook 4x30, 6 cellules.', '[{"k":"Cellules","v":"6"},{"k":"Compatibilité","v":"HP ProBook 4x30"}]'::jsonb),
  ('p90', 130, 'Batterie compatible HP/Compaq Business', 'Composantes', 18000, 10, 'NGS-3383', '/products/batterie-hp-compaq.jpg', 'Batterie de remplacement compatible portables professionnels HP/Compaq.', '[{"k":"Cellules","v":"6"},{"k":"Compatibilité","v":"HP / Compaq Business"}]'::jsonb),
  ('p91', 131, 'Batterie compatible générique (4 cellules)', 'Composantes', 15000, 12, 'NGS-3384', '/products/batterie-generique.jpg', 'Batterie de remplacement fine et légère, plusieurs compatibilités selon modèle.', '[{"k":"Cellules","v":"4"},{"k":"Compatibilité","v":"Multi-marques (à vérifier)"}]'::jsonb),
  ('p92', 132, 'Batterie compatible Dell/Sony fine', 'Composantes', 23000, 8, 'NGS-3385', '/products/batterie-dell-slim.jpg', 'Batterie fine format argenté compatible portables Dell et Sony, connecteur latéral.', '[{"k":"Type","v":"Fine, connecteur latéral"},{"k":"Compatibilité","v":"Dell / Sony"}]'::jsonb)
on conflict (id) do nothing;
