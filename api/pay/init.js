// POST /api/pay/init  { kind: 'order' | 'maintenance', id: <uuid> }
// Recalcule le montant côté serveur (jamais celui envoyé par le navigateur),
// crée la transaction CinetPay et renvoie l'URL de la page de paiement.
import { SERVICES } from '../../src/data.js';
import { adminDb, cinetpayInit, newTransactionId, paymentEnabled, roundTo5, siteUrl } from '../_lib/payment.js';

const DELIVERY_FEE = 3000; // doit rester identique à src/screens/Panier.jsx

function splitName(full) {
  const parts = String(full || '').trim().split(/\s+/);
  if (parts.length <= 1) return { first: parts[0] || 'Client', last: parts[0] || 'NG-Shop' };
  return { first: parts.slice(0, -1).join(' '), last: parts[parts.length - 1] };
}

async function initPayment(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
  if (!paymentEnabled()) return res.status(503).json({ error: 'paiement_indisponible' });

  const { kind, id } = req.body || {};
  if (!['order', 'maintenance'].includes(kind) || !/^[0-9a-f-]{36}$/i.test(String(id || ''))) {
    return res.status(400).json({ error: 'requete_invalide' });
  }

  const db = adminDb();
  let amount = 0;
  let description = '';
  let customer = {};

  if (kind === 'order') {
    const { data: order } = await db.from('orders').select('*').eq('id', id).maybeSingle();
    if (!order) return res.status(404).json({ error: 'commande_introuvable' });
    if (order.payment_status === 'Payée') return res.status(409).json({ error: 'deja_payee' });

    const ids = (order.items || []).map((i) => i.id);
    const { data: products } = await db.from('products').select('id, price').in('id', ids);
    const priceOf = Object.fromEntries((products || []).map((p) => [p.id, p.price]));
    const subtotal = (order.items || []).reduce((a, i) => {
      const price = priceOf[i.id];
      if (price == null) throw new Error('produit_introuvable');
      return a + price * Math.max(1, Number(i.qty) || 1);
    }, 0);
    if (subtotal <= 0) return res.status(400).json({ error: 'montant_invalide' });
    amount = roundTo5(subtotal + DELIVERY_FEE);
    description = `Commande NG-Shop ${String(id).slice(0, 8)}`;
    customer = order.customer || {};
    await db.from('orders').update({ total: amount, payment_status: 'En attente de paiement' }).eq('id', id);
  } else {
    const { data: reqRow } = await db.from('maintenance_requests').select('*').eq('id', id).maybeSingle();
    if (!reqRow) return res.status(404).json({ error: 'demande_introuvable' });
    if (reqRow.payment_status === 'Payée') return res.status(409).json({ error: 'deja_payee' });
    const service = SERVICES.find((s) => s.name === reqRow.service);
    if (!service) return res.status(400).json({ error: 'service_inconnu' });
    amount = roundTo5(service.price);
    description = `Maintenance NG-Shop : ${service.name}`;
    customer = reqRow.customer || {};
    await db.from('maintenance_requests').update({ price: amount, payment_status: 'En attente de paiement' }).eq('id', id);
  }

  const transactionId = newTransactionId();
  await db.from('payments').insert({ transaction_id: transactionId, kind, ref: id, amount });

  const base = siteUrl(req);
  const name = splitName(customer.name);
  try {
    const paymentUrl = await cinetpayInit({
      transaction_id: transactionId,
      amount,
      description: description.replace(/[^\p{L}\p{N} :.,'-]/gu, ' ').slice(0, 120),
      notify_url: `${base}/api/pay/notify`,
      return_url: `${base}/api/pay/return?transaction_id=${transactionId}`,
      customer_name: name.first,
      customer_surname: name.last,
      customer_phone_number: String(customer.phone || '').replace(/\s+/g, ''),
      customer_address: customer.address || 'Abidjan',
      customer_city: customer.commune || 'Abidjan',
      customer_country: 'CI',
      customer_state: 'CI',
      customer_zip_code: '00225',
      metadata: `${kind}:${id}`
    });
    return res.status(200).json({ payment_url: paymentUrl, transaction_id: transactionId });
  } catch (e) {
    console.error('CinetPay init error', e.details || e.message);
    await db.from('payments').update({ status: 'ERREUR_INIT', raw: e.details || null }).eq('transaction_id', transactionId);
    return res.status(502).json({ error: 'cinetpay_indisponible' });
  }
}

export default async function handler(req, res) {
  try {
    return await initPayment(req, res);
  } catch (e) {
    console.error('init error', e.message);
    return res.status(500).json({ error: e.message === 'produit_introuvable' ? 'produit_introuvable' : 'erreur_serveur' });
  }
}
