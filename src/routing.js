// Adresses (URL) des fiches produit : /produit/<nom-du-produit>-<id>
//
// L'identifiant reste à la fin de l'adresse : si le gérant renomme un produit,
// les anciens liens (partagés sur WhatsApp, indexés par Google…) continuent
// de fonctionner, et l'application affiche alors l'adresse à jour.
// Ce fichier est volontairement sans dépendance : il est aussi utilisé par
// scripts/prerender.mjs au moment du build.

export function slugify(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' et ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
}

export function productPath(p) {
  const slug = slugify(p.name);
  return '/produit/' + (slug ? slug + '-' : '') + p.id;
}

/** Identifiant du produit contenu dans une adresse /produit/..., ou null. */
export function productIdFromPath(pathname) {
  const m = /^\/produit\/([^/?#]+)\/?$/.exec(pathname || '');
  if (!m) return null;
  let seg = m[1];
  try {
    seg = decodeURIComponent(seg);
  } catch {
    // adresse mal encodée : on garde le texte tel quel
  }
  const i = seg.lastIndexOf('-');
  return i === -1 ? seg : seg.slice(i + 1);
}
