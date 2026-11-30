// Page de retour après paiement (CinetPay peut y revenir en GET ou en POST).
// On met à jour le statut puis on renvoie le client vers le site.
import { paymentEnabled, readTransactionId, syncTransaction } from '../_lib/payment.js';

export default async function handler(req, res) {
  const transactionId = readTransactionId(req);
  if (paymentEnabled() && transactionId) {
    try {
      await syncTransaction(transactionId);
    } catch (e) {
      console.error('return error', e.message);
    }
  }
  const safe = /^[A-Z0-9]{6,40}$/i.test(transactionId) ? transactionId : '';
  res.writeHead(303, { Location: safe ? `/?paiement=${safe}` : '/' });
  res.end();
}
