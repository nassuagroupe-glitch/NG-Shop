import { useEffect, useState } from 'react';
import { supabase } from './supabase.js';
import { reloadProducts } from './useProducts.js';

// Ventes encaissées en boutique (Caisse). L'enregistrement passe par la
// fonction SQL `record_sale` qui, dans une seule transaction, relit les prix
// en base, enregistre la vente et décrémente le stock.
export async function recordSale(lines, paymentMethod) {
  const { data, error } = await supabase.rpc('record_sale', {
    p_items: lines.map((l) => ({ id: l.id, qty: l.qty })),
    p_payment: paymentMethod
  });
  if (error) throw error;
  await reloadProducts();
  return data; // { id, total }
}

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

/** Ventes caisse depuis `since` (par défaut : aujourd'hui), en temps réel. */
export function useSales(since = null) {
  const [sales, setSales] = useState([]);
  const [loading, setLoading] = useState(true);
  const sinceIso = (since || startOfToday()).toISOString();

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const { data } = await supabase
        .from('sales')
        .select('*')
        .gte('created_at', sinceIso)
        .order('created_at', { ascending: false });
      if (cancelled) return;
      setSales(data || []);
      setLoading(false);
    };
    load();
    const channel = supabase
      .channel('sales-changes-' + sinceIso)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sales' }, load)
      .subscribe();
    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [sinceIso]);

  return { sales, loading };
}

export { startOfToday };
