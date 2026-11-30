import { useEffect, useState } from 'react';
import { supabase } from './supabase.js';

export const ONLINE_PAYMENT = 'Paiement en ligne';
export const ONLINE_PAYMENT_NOTE = 'Orange Money, MTN, Moov, Wave ou carte bancaire';

let configPromise = null;
let sandboxMode = false;

/** true si les clés CinetPay sont des clés de test (Sandbox : aucun argent réel). */
export function isPaymentSandbox() {
  return sandboxMode;
}
function loadConfig() {
  if (!configPromise) {
    configPromise = fetch('/api/pay/config')
      .then((r) => (r.ok ? r.json() : { enabled: false }))
      .then((j) => {
        sandboxMode = Boolean(j && j.enabled && j.sandbox);
        return Boolean(j && j.enabled);
      })
      .catch(() => false);
  }
  return configPromise;
}

/** true quand le paiement en ligne CinetPay est configuré côté serveur. */
export function usePaymentEnabled() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let alive = true;
    loadConfig().then((v) => { if (alive) setEnabled(v); });
    return () => { alive = false; };
  }, []);
  return enabled;
}

/** Crée la transaction côté serveur puis redirige vers la page CinetPay. */
export async function startOnlinePayment(kind, id) {
  const res = await fetch('/api/pay/init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, id })
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.payment_url) throw new Error(json.error || 'paiement_impossible');
  window.location.href = json.payment_url;
}

/** Statut d'une transaction au retour de CinetPay (rafraîchi tant qu'elle est en attente). */
export function usePaymentStatus(transactionId) {
  const [state, setState] = useState({ loading: true, payment: null });

  useEffect(() => {
    if (!transactionId) return undefined;
    let alive = true;
    let tries = 0;
    let timer = null;
    const load = async () => {
      const { data } = await supabase.rpc('get_payment_status', { p_transaction_id: transactionId });
      if (!alive) return;
      const payment = Array.isArray(data) ? data[0] || null : null;
      setState({ loading: false, payment });
      tries += 1;
      const pending = !payment || !['ACCEPTED', 'REFUSED', 'CANCELED', 'MONTANT_INCORRECT', 'ERREUR_INIT'].includes(payment.status);
      if (pending && tries < 20) timer = setTimeout(load, 4000);
    };
    load();
    return () => { alive = false; clearTimeout(timer); };
  }, [transactionId]);

  return state;
}
