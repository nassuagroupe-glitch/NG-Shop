// Code partagé par les fonctions serveur de paiement (Vercel).
// Les secrets ne sont lus QUE ici, côté serveur, jamais envoyés au navigateur :
//   CINETPAY_APIKEY, CINETPAY_SITE_ID, SUPABASE_SERVICE_ROLE_KEY
import { createClient } from '@supabase/supabase-js';

const CINETPAY_BASE = 'https://api-checkout.cinetpay.com/v2';

export function paymentEnabled() {
  return Boolean(process.env.CINETPAY_APIKEY && process.env.CINETPAY_SITE_ID && process.env.SUPABASE_SERVICE_ROLE_KEY && supabaseUrl());
}

function supabaseUrl() {
  return process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
}

export function adminDb() {
  return createClient(supabaseUrl(), process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}

export function siteUrl(req) {
  const proto = req.headers['x-forwarded-proto'] || 'https';
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  return `${proto}://${host}`;
}

export function newTransactionId() {
  return 'NG' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 7).toUpperCase();
}

// CinetPay exige un montant multiple de 5 (XOF).
export function roundTo5(n) {
  return Math.ceil(Math.max(0, Math.round(n)) / 5) * 5;
}

export async function cinetpayInit(payload) {
  const res = await fetch(`${CINETPAY_BASE}/payment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      apikey: process.env.CINETPAY_APIKEY,
      site_id: process.env.CINETPAY_SITE_ID,
      currency: 'XOF',
      channels: 'ALL',
      lang: 'FR',
      ...payload
    })
  });
  const json = await res.json().catch(() => null);
  if (!json || !json.data || !json.data.payment_url) {
    const err = new Error('cinetpay_init_failed');
    err.details = json;
    throw err;
  }
  return json.data.payment_url;
}

export async function cinetpayCheck(transactionId) {
  const res = await fetch(`${CINETPAY_BASE}/payment/check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      apikey: process.env.CINETPAY_APIKEY,
      site_id: process.env.CINETPAY_SITE_ID,
      transaction_id: transactionId
    })
  });
  return res.json().catch(() => null);
}

// Revérifie une transaction auprès de CinetPay (seule source de vérité) et
// met à jour le paiement + la commande / demande de maintenance associée.
// Retourne le statut enregistré.
export async function syncTransaction(transactionId) {
  const db = adminDb();
  const { data: payment } = await db.from('payments').select('*').eq('transaction_id', transactionId).maybeSingle();
  if (!payment) return null;
  if (payment.status === 'ACCEPTED') return 'ACCEPTED'; // déjà confirmé, idempotent

  const check = await cinetpayCheck(transactionId);
  const remoteStatus = check?.data?.status || 'EN_ATTENTE';
  const remoteAmount = Number(check?.data?.amount);
  const remoteCurrency = check?.data?.currency;

  let status = remoteStatus;
  // Un paiement « accepté » n'est validé que si le montant et la devise correspondent.
  if (status === 'ACCEPTED' && (!(remoteAmount >= payment.amount) || (remoteCurrency && remoteCurrency !== 'XOF'))) {
    status = 'MONTANT_INCORRECT';
  }

  await db.from('payments').update({
    status,
    payment_method: check?.data?.payment_method || null,
    raw: check,
    updated_at: new Date().toISOString()
  }).eq('transaction_id', transactionId);

  const table = payment.kind === 'order' ? 'orders' : 'maintenance_requests';
  if (status === 'ACCEPTED') {
    await db.from(table).update({ payment_status: 'Payée', paid_at: new Date().toISOString(), transaction_id: transactionId }).eq('id', payment.ref);
  } else if (['REFUSED', 'CANCELED', 'MONTANT_INCORRECT'].includes(status)) {
    await db.from(table).update({ payment_status: 'Échec du paiement' }).eq('id', payment.ref).neq('payment_status', 'Payée');
  }
  return status;
}

export function readTransactionId(req) {
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const q = req.query || {};
  return String(b.cpm_trans_id || b.transaction_id || q.cpm_trans_id || q.transaction_id || '').trim();
}
