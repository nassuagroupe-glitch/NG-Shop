import { useEffect, useSyncExternalStore } from 'react';
import { supabase } from './supabase.js';
import { PRODUCTS as SEED_PRODUCTS } from './data.js';

// Catalogue partagé par toute l'application.
// Source de vérité : la table Supabase `products`. Tant qu'elle n'a pas
// répondu (ou si elle n'existe pas encore), on affiche le dernier catalogue
// connu (cache local) puis, à défaut, le catalogue statique de data.js.

const CACHE_KEY = 'ng-shop-products-v1';

function readCache() {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    const list = raw ? JSON.parse(raw) : null;
    return Array.isArray(list) ? list : null;
  } catch {
    return null;
  }
}

let products = readCache() || SEED_PRODUCTS;
let fromDatabase = false;
const listeners = new Set();

function emit() {
  for (const l of listeners) l();
}

function fromRow(r) {
  return {
    id: r.id,
    name: r.name,
    cat: r.cat,
    price: Number(r.price),
    stock: Number(r.stock),
    code: r.code,
    image: r.image || null,
    blurb: r.blurb || '',
    specs: Array.isArray(r.specs) ? r.specs : [],
    visible: r.visible !== false,
    position: r.position ?? 0
  };
}

export async function reloadProducts() {
  const { data, error } = await supabase
    .from('products')
    .select('*')
    .order('position', { ascending: true })
    .order('created_at', { ascending: true });
  if (error || !data) return; // table absente / hors ligne : on garde l'existant
  products = data.map(fromRow);
  fromDatabase = true;
  try {
    // le cache public ne doit jamais contenir les produits masqués
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(products.filter((p) => p.visible)));
  } catch {
    // stockage indisponible
  }
  emit();
}

let started = false;
function start() {
  if (started) return;
  started = true;
  reloadProducts();
  supabase
    .channel('products-changes')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, reloadProducts)
    .subscribe();
  // la connexion/déconnexion du gérant change ce qu'il a le droit de voir (produits masqués)
  supabase.auth.onAuthStateChange(() => reloadProducts());
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getProducts() {
  return products;
}

export function isCatalogFromDatabase() {
  return fromDatabase;
}

/** Tous les produits (y compris masqués si le gérant est connecté). */
export function useAllProducts() {
  useEffect(start, []);
  return useSyncExternalStore(subscribe, getProducts);
}

/** Produits visibles en boutique. */
export function useProducts() {
  const all = useAllProducts();
  return all.filter((p) => p.visible !== false);
}

export function findProduct(id) {
  return products.find((p) => p.id === id) || null;
}

// ---------- Écriture (gérant connecté uniquement, protégé par RLS) ----------

function toRow(p) {
  return {
    name: p.name.trim(),
    cat: p.cat.trim(),
    price: Math.max(0, Math.round(Number(p.price) || 0)),
    stock: Math.max(0, Math.round(Number(p.stock) || 0)),
    code: p.code.trim(),
    image: p.image || null,
    blurb: (p.blurb || '').trim(),
    specs: (p.specs || []).filter((s) => s.k.trim() && s.v.trim()),
    visible: p.visible !== false,
    updated_at: new Date().toISOString()
  };
}

export async function createProduct(p) {
  const id = 'p' + Date.now().toString(36);
  const position = products.reduce((m, x) => Math.max(m, x.position || 0), 0) + 1;
  const { error } = await supabase.from('products').insert({ id, position, ...toRow(p) });
  if (error) throw error;
  await reloadProducts();
  return id;
}

export async function updateProduct(id, p) {
  const { error } = await supabase.from('products').update(toRow(p)).eq('id', id);
  if (error) throw error;
  await reloadProducts();
}

export async function setProductStock(id, stock) {
  const { error } = await supabase
    .from('products')
    .update({ stock: Math.max(0, Math.round(Number(stock) || 0)), updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
  await reloadProducts();
}

export async function setProductVisible(id, visible) {
  const { error } = await supabase.from('products').update({ visible, updated_at: new Date().toISOString() }).eq('id', id);
  if (error) throw error;
  await reloadProducts();
}

export async function deleteProduct(id) {
  const { error } = await supabase.from('products').delete().eq('id', id);
  if (error) throw error;
  await reloadProducts();
}

// Redimensionne la photo (les photos de tablette font souvent 3-5 Mo)
// puis l'envoie dans le bucket public `products` de Supabase Storage.
function resizeImage(file, maxSize = 1200) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('conversion impossible'))), 'image/jpeg', 0.85);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('image illisible'));
    };
    img.src = url;
  });
}

export async function uploadProductImage(file) {
  const blob = await resizeImage(file);
  const path = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  const { error } = await supabase.storage.from('products').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
  if (error) throw error;
  return supabase.storage.from('products').getPublicUrl(path).data.publicUrl;
}
