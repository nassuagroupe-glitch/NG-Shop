// GET|POST /api/rebuild            : relance un déploiement SI le catalogue a changé.
// GET|POST /api/rebuild?dry=1      : compare seulement, ne déclenche rien (pour tester).
//
// Pourquoi : les pages produit et le sitemap.xml sont générés au build (scripts/prerender.mjs).
// Un produit ajouté, renommé, retiré ou changé de prix dans l'admin n'y apparaît qu'au
// déploiement suivant. Cette fonction compare l'empreinte du catalogue Supabase avec celle
// du site en ligne (/catalog-fingerprint.json, écrite au build) et appelle le Deploy Hook
// Vercel uniquement si elles diffèrent.
//
// Appelée chaque nuit par la tâche planifiée de vercel.json (« crons »), et au besoin par
// un Database Webhook Supabase. Variables d'environnement (Vercel, environnement Production) :
//   CRON_SECRET             secret partagé ; Vercel l'envoie tout seul en « Authorization: Bearer … »
//   VERCEL_DEPLOY_HOOK_URL  adresse du Deploy Hook (Project Settings > Git > Deploy Hooks)

import { timingSafeEqual } from 'node:crypto';
import { catalogFingerprint, fetchCatalog } from './_lib/catalog.js';

const HOOK_PREFIX = 'https://api.vercel.com/v1/integrations/deploy/';

function authorized(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false; // sans secret configuré, la fonction reste fermée
  const given = Buffer.from(String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function siteOrigin() {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/+$/, '');
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return 'https://ng-shop-one.vercel.app';
}

/** Empreinte du catalogue actuellement en ligne, ou null si le site n'en publie pas encore. */
async function deployedFingerprint() {
  try {
    const res = await fetch(`${siteOrigin()}/catalog-fingerprint.json?t=${Date.now()}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(8000)
    });
    if (!res.ok) return null;
    const json = await res.json();
    return typeof json.hash === 'string' ? json.hash : null;
  } catch {
    return null;
  }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!authorized(req)) return res.status(401).json({ error: 'non_autorise' });

  const dry = req.query?.dry === '1';
  const hook = process.env.VERCEL_DEPLOY_HOOK_URL || '';
  if (!dry && !hook.startsWith(HOOK_PREFIX)) return res.status(500).json({ error: 'deploy_hook_non_configure' });

  let live;
  try {
    live = catalogFingerprint(await fetchCatalog(process.env));
  } catch (e) {
    // Supabase injoignable ou catalogue vide : on ne relance rien (cela ne ferait que republier la même chose).
    return res.status(502).json({ error: 'catalogue_illisible', detail: e.message });
  }

  const deployed = await deployedFingerprint();
  if (live === deployed) return res.status(200).json({ changed: false, hash: live });
  if (dry) return res.status(200).json({ changed: true, triggered: false, dry: true, live, deployed });

  try {
    const r = await fetch(hook, { method: 'POST', signal: AbortSignal.timeout(10000) });
    if (!r.ok) return res.status(502).json({ error: 'deploy_hook_refuse', status: r.status });
  } catch (e) {
    return res.status(502).json({ error: 'deploy_hook_injoignable', detail: e.message });
  }
  return res.status(200).json({ changed: true, triggered: true, live, deployed });
}
