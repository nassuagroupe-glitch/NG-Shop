// Met à jour le titre et les balises SEO de la page pendant que l'on consulte un produit,
// puis remet ceux de la page d'accueil (ceux de index.html) en quittant la fiche.

const JSONLD_ID = 'page-jsonld';

const TAGS = [
  { key: 'description', selector: 'meta[name="description"]', attr: 'content' },
  { key: 'url', selector: 'link[rel="canonical"]', attr: 'href' },
  { key: 'ogTitle', selector: 'meta[property="og:title"]', attr: 'content' },
  { key: 'ogDescription', selector: 'meta[property="og:description"]', attr: 'content' },
  { key: 'ogUrl', selector: 'meta[property="og:url"]', attr: 'content' },
  { key: 'ogImage', selector: 'meta[property="og:image"]', attr: 'content' },
  { key: 'twTitle', selector: 'meta[name="twitter:title"]', attr: 'content' },
  { key: 'twDescription', selector: 'meta[name="twitter:description"]', attr: 'content' },
  { key: 'twImage', selector: 'meta[name="twitter:image"]', attr: 'content' }
];

let defaults = null;

function snapshot() {
  if (defaults) return defaults;
  // Page produit générée au build : les valeurs de l'accueil y sont conservées à part.
  const saved = document.getElementById('home-meta');
  if (saved) {
    try {
      defaults = JSON.parse(saved.textContent);
      return defaults;
    } catch {
      // JSON illisible : on retombe sur la lecture de la page courante
    }
  }
  defaults = { title: document.title, values: {} };
  for (const t of TAGS) {
    const el = document.querySelector(t.selector);
    defaults.values[t.key] = el ? el.getAttribute(t.attr) : null;
  }
  return defaults;
}

function setTag(t, value) {
  const el = document.querySelector(t.selector);
  if (el && value != null) el.setAttribute(t.attr, value);
}

/** Applique les balises d'un produit (résultat de productSeo). */
export function applyPageMeta({ title, description, url, image, jsonLd }) {
  snapshot();
  document.title = title;
  const v = {
    description, url, ogTitle: title, ogDescription: description, ogUrl: url,
    ogImage: image, twTitle: title, twDescription: description, twImage: image
  };
  for (const t of TAGS) setTag(t, v[t.key]);

  let script = document.getElementById(JSONLD_ID);
  if (!script) {
    script = document.createElement('script');
    script.type = 'application/ld+json';
    script.id = JSONLD_ID;
    document.head.appendChild(script);
  }
  script.textContent = JSON.stringify(jsonLd);
}

/** Remet les balises de la page d'accueil. */
export function resetPageMeta() {
  if (!defaults) return;
  document.title = defaults.title;
  for (const t of TAGS) setTag(t, defaults.values[t.key]);
  const script = document.getElementById(JSONLD_ID);
  if (script) script.remove();
}
