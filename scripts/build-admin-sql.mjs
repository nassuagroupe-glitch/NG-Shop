// Génère supabase-admin.sql = schéma admin + reprise des produits de src/data.js
// Usage : node scripts/build-admin-sql.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { PRODUCTS } from '../src/data.js';

const root = new URL('..', import.meta.url);
const schema = readFileSync(new URL('scripts/admin-schema.sql', root), 'utf8');

const lit = (s) => (s == null ? 'null' : "'" + String(s).replace(/'/g, "''") + "'");

const rows = PRODUCTS.map((p, i) =>
  `  (${lit(p.id)}, ${i + 1}, ${lit(p.name)}, ${lit(p.cat)}, ${Math.round(p.price)}, ${Math.round(p.stock)}, ${lit(p.code)}, ${lit(p.image || null)}, ${lit(p.blurb || '')}, ${lit(JSON.stringify(p.specs || []))}::jsonb)`
);

const seed =
  'insert into products (id, position, name, cat, price, stock, code, image, blurb, specs) values\n' +
  rows.join(',\n') +
  '\non conflict (id) do nothing;\n';

writeFileSync(new URL('supabase-admin.sql', root), schema + seed);
console.log(`supabase-admin.sql écrit (${PRODUCTS.length} produits)`);
