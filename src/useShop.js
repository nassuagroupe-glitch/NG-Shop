import { useEffect, useRef, useState } from 'react';
import { getProducts } from './useProducts.js';
import { productIdFromPath, productPath } from './routing.js';

const STORAGE_KEY = 'ng-shop-state-v1';

const DEFAULT_STATE = {
  screen: 'boutique', role: 'Client', cat: 'Tous', q: '', pid: 'p1',
  cart: {}, pay: 'Orange Money', step: 2,
  inter: 'Sur site', slot: 'Jeudi matin', requestSent: false,
  posLines: [], scan: '', cashDone: false
};

function loadSaved() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_STATE;
    const saved = JSON.parse(raw);
    return { ...DEFAULT_STATE, ...saved };
  } catch {
    return DEFAULT_STATE;
  }
}

function loadInitial() {
  const state = loadSaved();
  // Une adresse /produit/... (lien partagé, résultat Google) l'emporte sur l'écran mémorisé.
  const pid = productIdFromPath(window.location.pathname);
  if (pid) return { ...state, screen: 'produit', pid };
  // À l'accueil (/), on ne rouvre pas le dernier produit consulté : l'adresse fait foi,
  // et ce produit a pu être retiré du catalogue entre-temps.
  return state.screen === 'produit' ? { ...state, screen: 'boutique' } : state;
}

export function useShop() {
  const [st, setSt] = useState(loadInitial);
  const firstSync = useRef(true);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(st));
    } catch {
      // stockage indisponible (navigation privée, quota) — l'app reste utilisable en mémoire
    }
  }, [st]);

  // État -> adresse : un produit ouvert a son adresse /produit/..., tout autre écran revient à /.
  useEffect(() => {
    const first = firstSync.current;
    firstSync.current = false;
    const urlPid = productIdFromPath(window.location.pathname);
    // replaceState au premier passage (pas d'entrée d'historique en plus), pushState ensuite
    // (le bouton « Précédent » du navigateur fonctionne).
    const change = (path) => window.history[first ? 'replaceState' : 'pushState'](null, '', path);
    if (st.screen === 'produit') {
      if (urlPid === st.pid) return; // déjà sur la bonne adresse
      const p = getProducts().find((x) => x.id === st.pid);
      if (p) change(productPath(p));
    } else if (urlPid !== null) {
      change('/');
    }
  }, [st.screen, st.pid]);

  // Adresse -> état : boutons Précédent / Suivant du navigateur.
  useEffect(() => {
    const onPop = () => {
      const pid = productIdFromPath(window.location.pathname);
      setSt((s) => {
        if (pid) return { ...s, screen: 'produit', pid };
        return s.screen === 'produit' ? { ...s, screen: 'boutique' } : s;
      });
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const patch = (p) => setSt((s) => ({ ...s, ...(typeof p === 'function' ? p(s) : p) }));

  return {
    st,
    go: (screen) => patch({ screen }),

    setRole: (role) => patch({
      role,
      screen: role === 'Gérant' ? 'dashboard' : role === 'Technicien' ? 'suivi' : 'boutique'
    }),
    setCat: (cat) => patch({ cat }),
    setQ: (q) => patch({ q }),
    openProduct: (pid) => patch({ screen: 'produit', pid }),
    addToCart: (id) => patch((s) => ({
      cart: { ...s.cart, [id]: (s.cart[id] || 0) + 1 }
    })),
    incCart: (id) => patch((s) => ({ cart: { ...s.cart, [id]: s.cart[id] + 1 } })),
    decCart: (id) => patch((s) => {
      const c = { ...s.cart };
      if (c[id] > 1) c[id] -= 1; else delete c[id];
      return { cart: c };
    }),
    removeCart: (id) => patch((s) => {
      const c = { ...s.cart };
      delete c[id];
      return { cart: c };
    }),
    setPay: (pay) => patch({ pay }),
    clearCart: () => patch({ cart: {} }),

    setInter: (inter) => patch({ inter, requestSent: false }),
    setSlot: (slot) => patch({ slot, requestSent: false }),
    sendRequest: () => patch({ requestSent: true }),

    advanceStep: () => patch((s) => ({ step: Math.min(4, s.step + 1) })),

    setScan: (scan) => patch({ scan }),
    addCode: (code) => patch((s) => {
      const p = getProducts().find((x) => x.visible !== false && x.code.toLowerCase() === code.trim().toLowerCase());
      if (!p) return {};
      const lines = s.posLines.slice();
      const i = lines.findIndex((l) => l.code === p.code);
      if (i >= 0) lines[i] = { code: p.code, qty: lines[i].qty + 1 };
      else lines.push({ code: p.code, qty: 1 });
      return { posLines: lines, scan: '', cashDone: false };
    }),
    incPos: (code) => patch((s) => ({
      posLines: s.posLines.map((l) => (l.code === code ? { ...l, qty: l.qty + 1 } : l)), cashDone: false
    })),
    decPos: (code) => patch((s) => ({
      posLines: s.posLines.map((l) => (l.code === code ? { ...l, qty: l.qty - 1 } : l)).filter((l) => l.qty > 0), cashDone: false
    })),
    removePos: (code) => patch((s) => ({ posLines: s.posLines.filter((l) => l.code !== code), cashDone: false })),
    cashOut: () => patch({ posLines: [], scan: '', cashDone: true }),
    clearPos: () => patch({ posLines: [], cashDone: false })
  };
}
