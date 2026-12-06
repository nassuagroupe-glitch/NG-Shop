// Catalogue public (produits visibles) et son « empreinte ».
//
// Utilisé par :
//  - scripts/prerender.mjs : au build, pour générer les pages produit et le sitemap,
//    puis enregistrer l'empreinte du catalogue publié (dist/catalog-fingerprint.json) ;
//  - api/rebuild.js : pour savoir si le catalogue a changé depuis le dernier déploiement.
//
// L'empreinte ne porte que sur ce qui apparaît dans les pages générées : un changement de
// stock (7 -> 6 en stock) ne la modifie pas, seul le passage en rupture / retour en stock
// la modifie. Cela évite de redéployer à chaque vente.

import { createHash } from 'node:crypto';

export function supabaseConfig(env = process.env) {
  return {
    url: env.SUPABASE_URL || env.VITE_SUPABASE_URL || '',
    key: env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || ''
  };
}

/** Produits visibles, lus dans Supabase avec la clé publique. Lève une erreur si illisible ou vide. */
export async function fetchCatalog(env = process.env) {
  const { url, key } = supabaseConfig(env);
  if (!url || !key) throw new Error('SUPABASE_URL / clé publique absentes');
  const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/products?select=*&visible=eq.true&order=position.asc`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) throw new Error(`Supabase a répondu HTTP ${res.status}`);
  const rows = await res.json();
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('catalogue vide ou illisible');
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    cat: r.cat,
    price: Number(r.price),
    stock: Number(r.stock),
    code: r.code,
    image: r.image || null,
    blurb: r.blurb || ''
  }));
}

/** Empreinte stable (16 caractères) de ce qui est publié dans les pages générées. */
export function catalogFingerprint(products) {
  const rows = products
    .map((p) => [p.id, p.name, p.cat, Number(p.price), Number(p.stock) > 0, p.code, p.image || '', p.blurb || ''])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0, 16);
}
