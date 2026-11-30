// GET /api/pay/status?transaction_id=NG… : resynchronise une transaction avec
// CinetPay et renvoie son statut (diagnostic ; aucune donnée secrète).
import { cinetpayCheck, paymentEnabled, readTransactionId, syncTransaction } from '../_lib/payment.js';

function shape(obj, depth = 0) {
  // structure de la réponse (clés + valeurs courtes) sans données personnelles
  if (!obj || typeof obj !== 'object' || depth > 2) return typeof obj;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (['user', 'client_email', 'email', 'phone_number', 'client_phone_number', 'name'].includes(k)) { out[k] = '…'; continue; }
    out[k] = v && typeof v === 'object' ? shape(v, depth + 1) : typeof v === 'string' && v.length > 60 ? v.slice(0, 60) + '…' : v;
  }
  return out;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const transactionId = readTransactionId(req);
  if (!paymentEnabled() || !/^NG[A-Z0-9]{6,30}$/.test(transactionId)) return res.status(400).json({ error: 'requete_invalide' });
  try {
    const remote = await cinetpayCheck(transactionId);
    const local = await syncTransaction(transactionId);
    return res.status(200).json({ local, remote: shape(remote) });
  } catch (e) {
    return res.status(502).json({ error: e.message });
  }
}
