import { fmt } from './data.js';
import { productPath } from './routing.js';

// Titre, description, aperçu de partage et données structurées d'une fiche produit.
// Utilisé à deux endroits, pour que les deux donnent exactement le même résultat :
//  - dans le navigateur (src/seo.js) quand on ouvre un produit ;
//  - au build (scripts/prerender.mjs) pour générer une page HTML par produit,
//    lisible sans JavaScript par Google, WhatsApp, Facebook…

function absolute(origin, src) {
  if (!src) return null;
  return /^https?:\/\//i.test(src) ? src : origin + (src.startsWith('/') ? '' : '/') + src;
}

function shorten(text, max) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  return t.slice(0, max - 1).replace(/\s+\S*$/, '') + '…';
}

/** rating : { average, count } ou null */
export function productSeo(p, origin, rating = null) {
  const url = origin + productPath(p);
  const image = absolute(origin, p.image);
  const title = `${p.name} – ${fmt(p.price)} | NG-Shop Abidjan`;
  const description = shorten(`${p.name} à ${fmt(p.price)}, garantie atelier 12 mois, livraison en Côte d'Ivoire. ${p.blurb || ''}`, 158);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: p.name,
    description: shorten(p.blurb || p.name, 300),
    sku: p.code,
    category: p.cat,
    url,
    offers: {
      '@type': 'Offer',
      url,
      priceCurrency: 'XOF',
      price: String(p.price),
      availability: p.stock > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      seller: { '@type': 'Organization', name: 'NG-Shop' }
    }
  };
  if (image) jsonLd.image = [image];
  if (rating && rating.count > 0) {
    jsonLd.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: String(Math.round(rating.average * 10) / 10),
      reviewCount: String(rating.count)
    };
  }
  return { title, description, url, image, jsonLd };
}
