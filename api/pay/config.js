// GET /api/pay/config → { enabled } : le site n'affiche l'option de paiement
// en ligne que lorsque les clés CinetPay sont configurées dans Vercel.
import { isSandbox, paymentEnabled } from '../_lib/payment.js';

export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ enabled: paymentEnabled(), sandbox: paymentEnabled() && isSandbox() });
}
