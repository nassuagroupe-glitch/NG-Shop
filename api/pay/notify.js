// URL de notification appelée par CinetPay (POST JSON) quand une transaction
// atteint un statut final. On ne croit pas le contenu reçu : on revérifie le
// statut directement auprès de CinetPay avant de marquer quoi que ce soit payé.
import { cinetpayCheck, paymentEnabled, syncTransaction } from '../_lib/payment.js';

export default async function handler(req, res) {
  if (paymentEnabled()) {
    try {
      const b = req.body && typeof req.body === 'object' ? req.body : {};
      let merchantId = String(b.merchant_transaction_id || '').trim();
      if (!merchantId && b.transaction_id) {
        const check = await cinetpayCheck(String(b.transaction_id));
        merchantId = String(check?.merchant_transaction_id || '').trim();
      }
      if (merchantId) await syncTransaction(merchantId);
    } catch (e) {
      console.error('notify error', e.message);
    }
  }
  res.status(200).send('OK');
}
