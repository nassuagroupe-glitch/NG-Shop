// Code partagé par les fonctions serveur de paiement (Vercel).
// Les secrets ne sont lus QUE ici, côté serveur, jamais envoyés au navigateur :
//   CINETPAY_API_KEY, CINETPAY_API_PASSWORD, SUPABASE_SERVICE_ROLE_KEY
import { createClient } from '@supabase/supabase-js';

// Nouvelle API CinetPay v1 (comptes panel.cinetpay.net).
// La clé détermine l'environnement : sk_test_… = Sandbox, sk_live_… = Production.
// Relais optionnel à IP fixe (CinetPay impose une liste blanche IP, or Vercel
// n'a pas d'IP fixe) : CINETPAY_PROXY_URL = https://relais.exemple.com/sandbox
// (ou /live) et CINETPAY_PROXY_SECRET = secret partagé vérifié par le relais.
function relayHeaders() {
  return process.env.CINETPAY_PROXY_URL && process.env.CINETPAY_PROXY_SECRET
    ? { 'X-Relay-Secret': process.env.CINETPAY_PROXY_SECRET }
    : {};
}

function cinetpayBase() {
  if (process.env.CINETPAY_PROXY_URL) return process.env.CINETPAY_PROXY_URL.replace(/\/$/, '');
  if (process.env.CINETPAY_BASE_URL) return process.env.CINETPAY_BASE_URL.replace(/\/$/, '');
  return String(process.env.CINETPAY_API_KEY || '').startsWith('sk_live_') ? 'https://api.cinetpay.co' : 'https://api.cinetpay.net';
}

export function isSandbox() {
  return !String(process.env.CINETPAY_API_KEY || '').startsWith('sk_live_');
}

export function paymentEnabled() {
  return Boolean(process.env.CINETPAY_API_KEY && process.env.CINETPAY_API_PASSWORD && process.env.SUPABASE_SERVICE_ROLE_KEY && supabaseUrl());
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

export function roundAmount(n) {
  return Math.max(0, Math.round(Number(n) || 0));
}

// Jeton OAuth, gardé en mémoire de la fonction (valable ~24 h côté CinetPay).
let tokenCache = { token: null, until: 0 };

async function getToken(force = false) {
  if (!force && tokenCache.token && Date.now() < tokenCache.until) return tokenCache.token;
  const res = await fetch(`${cinetpayBase()}/v1/oauth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...relayHeaders() },
    body: JSON.stringify({ api_key: process.env.CINETPAY_API_KEY, api_password: process.env.CINETPAY_API_PASSWORD })
  });
  const json = await res.json().catch(() => null);
  if (!json || !json.access_token) {
    const err = new Error('cinetpay_auth_failed');
    err.details = json;
    throw err;
  }
  tokenCache = { token: json.access_token, until: Date.now() + 20 * 3600 * 1000 };
  return json.access_token;
}

async function cinetpayRequest(method, path, body) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getToken(attempt > 0);
    const res = await fetch(`${cinetpayBase()}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${token}`, ...relayHeaders() },
      body: body ? JSON.stringify(body) : undefined
    });
    const json = await res.json().catch(() => null);
    const expired = json && (json.code === 1003 || json.code === 1002 || json.status === 'EXPIRED_TOKEN' || json.status === 'INVALID_TOKEN');
    if (expired && attempt === 0) continue;
    return json;
  }
  return null;
}

export async function cinetpayInit(payload) {
  const json = await cinetpayRequest('POST', '/v1/payment', {
    currency: 'XOF',
    lang: 'fr',
    channel: 'PUSH',
    ...payload
  });
  const url = json?.payment_url || json?.data?.payment_url;
  if (!url) {
    const err = new Error('cinetpay_init_failed');
    err.details = json;
    throw err;
  }
  return url;
}

export async function cinetpayCheck(merchantTransactionId) {
  return cinetpayRequest('GET', `/v1/payment/${encodeURIComponent(merchantTransactionId)}`);
}

const FAILED_STATUSES = ['FAILED', 'EXPIRED', 'INSUFFICIENT_BALANCE', 'USER_NOT_FOUND', 'USER_IS_BLOCKED', 'NOT_ALLOWED', 'OTP_ERROR', 'OTP_EXPIRED'];

// Revérifie une transaction auprès de CinetPay (seule source de vérité) et
// met à jour le paiement + la commande / demande de maintenance associée.
// Retourne le statut enregistré.
export async function syncTransaction(transactionId) {
  const db = adminDb();
  const { data: payment } = await db.from('payments').select('*').eq('transaction_id', transactionId).maybeSingle();
  if (!payment) return null;
  if (payment.status === 'ACCEPTED') return 'ACCEPTED'; // déjà confirmé, idempotent

  const check = await cinetpayCheck(transactionId);
  const remote = check?.status || check?.data?.status || '';
  // Statut interne : ACCEPTED (payé), REFUSED (échec), EN_ATTENTE (en cours)
  let status = 'EN_ATTENTE';
  if (remote === 'SUCCESS') status = 'ACCEPTED';
  else if (FAILED_STATUSES.includes(remote)) status = 'REFUSED';

  await db.from('payments').update({
    status,
    payment_method: check?.payment_method || check?.data?.payment_method || null,
    raw: check,
    updated_at: new Date().toISOString()
  }).eq('transaction_id', transactionId);

  const table = payment.kind === 'order' ? 'orders' : 'maintenance_requests';
  if (status === 'ACCEPTED') {
    await db.from(table).update({ payment_status: 'Payée', paid_at: new Date().toISOString(), transaction_id: transactionId }).eq('id', payment.ref);
  } else if (status === 'REFUSED') {
    await db.from(table).update({ payment_status: 'Échec du paiement' }).eq('id', payment.ref).neq('payment_status', 'Payée');
  }
  return status;
}

export function readTransactionId(req) {
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const q = req.query || {};
  // notre identifiant (merchant_transaction_id) en priorité ; ?transaction_id= sur nos URL de retour
  return String(b.merchant_transaction_id || q.transaction_id || q.merchant_transaction_id || '').trim();
}
