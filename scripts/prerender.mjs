// Exécuté après « vite build » (voir package.json).
//
// Pour chaque produit visible, génère dist/produit/<nom>-<id>/index.html : la même
// application, mais avec le titre, la description, l'aperçu de partage et les données
// structurées du produit déjà écrits dans le HTML. WhatsApp, Facebook et les robots
// qui n'exécutent pas JavaScript les lisent tels quels. Génère aussi dist/sitemap.xml.
//
// Catalogue : lu depuis Supabase (même source que le site) ; si Supabase est injoignable,
// on utilise le catalogue de secours src/data.js. Un échec ici ne bloque jamais le déploiement.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';
import { PRODUCTS as SEED_PRODUCTS, fmt } from '../src/data.js';
import { productPath } from '../src/routing.js';
import { productSeo } from '../src/seoData.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const env = loadEnv('production', root, 'VITE_');

const SITE_URL = (
  process.env.SITE_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL : '') ||
  'https://ng-shop-one.vercel.app'
).replace(/\/+$/, '');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function loadProducts() {
  const url = env.VITE_SUPABASE_URL;
  const key = env.VITE_SUPABASE_ANON_KEY;
  if (url && key) {
    try {
      const res = await fetch(`${url}/rest/v1/products?select=*&visible=eq.true&order=position.asc`, {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(10000)
      });
      if (res.ok) {
        const rows = await res.json();
        if (Array.isArray(rows) && rows.length > 0) {
          console.log(`[prerender] ${rows.length} produits lus depuis Supabase`);
          return rows.map((r) => ({
            id: r.id, name: r.name, cat: r.cat, price: Number(r.price), stock: Number(r.stock),
            code: r.code, image: r.image || null, blurb: r.blurb || ''
          }));
        }
      }
      console.warn(`[prerender] Supabase a répondu sans produits (HTTP ${res.status}) : catalogue de secours utilisé`);
    } catch (e) {
      console.warn('[prerender] Supabase injoignable (' + e.message + ') : catalogue de secours utilisé');
    }
  } else {
    console.warn('[prerender] VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY absents : catalogue de secours utilisé');
  }
  return SEED_PRODUCTS.filter((p) => p.visible !== false);
}

// Remplace l'attribut d'une balise ; renvoie [html, ancienneValeur].
function setAttr(html, tagPattern, attr, value) {
  let old = null;
  const re = new RegExp(`(<${tagPattern}[^>]*?\\s${attr}=")([^"]*)(")`);
  const out = html.replace(re, (_, a, v, b) => { old = v; return a + esc(value) + b; });
  if (old === null) console.warn(`[prerender] balise introuvable dans index.html : ${tagPattern}`);
  return [out, old];
}

const TAGS = [
  ['description', 'meta\\s+name="description"', 'content', 'description'],
  ['url', 'link\\s+rel="canonical"', 'href', 'url'],
  ['ogTitle', 'meta\\s+property="og:title"', 'content', 'title'],
  ['ogDescription', 'meta\\s+property="og:description"', 'content', 'description'],
  ['ogUrl', 'meta\\s+property="og:url"', 'content', 'url'],
  ['ogImage', 'meta\\s+property="og:image"', 'content', 'image'],
  ['twTitle', 'meta\\s+name="twitter:title"', 'content', 'title'],
  ['twDescription', 'meta\\s+name="twitter:description"', 'content', 'description'],
  ['twImage', 'meta\\s+name="twitter:image"', 'content', 'image']
];

function render(template, p) {
  const seo = productSeo(p, SITE_URL);
  let html = template;
  const home = { title: null, values: {} };

  html = html.replace(/<title>([\s\S]*?)<\/title>/, (_, old) => {
    home.title = old.replace(/&amp;/g, '&');
    return `<title>${esc(seo.title)}</title>`;
  });
  for (const [key, tag, attr, field] of TAGS) {
    if (!seo[field]) continue; // pas d'image : on garde celle de l'accueil
    let old;
    [html, old] = setAttr(html, tag, attr, seo[field]);
    home.values[key] = old === null ? null : old.replace(/&amp;/g, '&').replace(/&quot;/g, '"');
  }
  html = html.replace('property="og:type" content="website"', 'property="og:type" content="product"');

  // sauvegarde des valeurs de l'accueil (restaurées par src/seo.js quand on quitte la fiche)
  const safe = (s) => s.replace(/</g, '\\u003c');
  const head =
    `<script type="application/json" id="home-meta">${safe(JSON.stringify(home))}</script>\n` +
    `    <script type="application/ld+json" id="page-jsonld">${safe(JSON.stringify(seo.jsonLd))}</script>\n  `;
  html = html.replace('</head>', head + '</head>');

  // contenu lisible sans JavaScript
  const noscript =
    `<noscript><h1>${esc(p.name)}</h1><p>${esc(p.blurb || '')}</p><p>${esc(fmt(p.price))} – NG-Shop, Abidjan</p></noscript>`;
  html = html.replace('<div id="root"></div>', `<div id="root"></div>\n    ${noscript}`);
  return html;
}

async function main() {
  const template = await readFile(path.join(dist, 'index.html'), 'utf8');
  const products = await loadProducts();
  const today = new Date().toISOString().slice(0, 10);
  const urls = [{ loc: SITE_URL + '/', priority: '1.0', changefreq: 'weekly' }];

  for (const p of products) {
    if (!p.id || !p.name) continue;
    const rel = productPath(p); // /produit/<nom>-<id>
    const dir = path.join(dist, ...rel.split('/').filter(Boolean));
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'index.html'), render(template, p), 'utf8');
    urls.push({ loc: SITE_URL + rel, priority: '0.8', changefreq: 'weekly' });
  }

  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map((u) => `  <url>\n    <loc>${esc(u.loc)}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`).join('\n') +
    '\n</urlset>\n';
  await writeFile(path.join(dist, 'sitemap.xml'), xml, 'utf8');
  console.log(`[prerender] ${urls.length - 1} pages produit + sitemap.xml générés (${SITE_URL})`);
}

main().catch((e) => {
  // On ne casse pas le déploiement : le site reste utilisable sans les pages pré-générées.
  console.warn('[prerender] échec, pages produit non générées :', e.message);
});
