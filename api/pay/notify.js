// URL de notification appelée par CinetPay (GET ou POST) à chaque changement
// de statut. On ne croit pas le contenu reçu : on revérifie auprès de CinetPay.
import { paymentEnabled, readTransactionId, syncTransaction } from '../_lib/payment.js';

export default async function handler(req, res) {
  const transactionId = readTransactionId(req);
  if (paymentEnabled() && transactionId) {
    try {
      await syncTransaction(transactionId);
    } catch (e) {
      console.error('notify error', e.message);
    }
  }
  res.status(200).send('OK');
}
