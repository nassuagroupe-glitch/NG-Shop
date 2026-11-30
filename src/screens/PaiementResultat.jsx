import { useState } from 'react';
import { fmt } from '../data.js';
import { usePaymentStatus, startOnlinePayment } from '../usePayment.js';

export default function PaiementResultat({ transactionId, onClose }) {
  const { loading, payment } = usePaymentStatus(transactionId);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState(false);

  const retry = async () => {
    setRetrying(true);
    setRetryError(false);
    try {
      await startOnlinePayment(payment.kind, payment.ref);
    } catch {
      setRetryError(true);
      setRetrying(false);
    }
  };

  const ref = payment ? String(payment.ref).slice(0, 8).toUpperCase() : '';
  const what = payment?.kind === 'maintenance' ? 'demande de maintenance' : 'commande';
  const accepted = payment?.status === 'ACCEPTED';
  const failed = payment && ['REFUSED', 'CANCELED', 'MONTANT_INCORRECT', 'ERREUR_INIT'].includes(payment.status);

  return (
    <section style={{ maxWidth: 560 }}>
      <h1 style={{ marginBottom: 14 }}>Paiement en ligne</h1>
      {loading && <p style={{ opacity: 0.6 }}>Vérification du paiement…</p>}

      {!loading && !payment && (
        <div className="notice">Transaction introuvable. Si vous avez été débité, contactez-nous sur WhatsApp avec la référence {transactionId}.</div>
      )}

      {accepted && (
        <div className="notice" style={{ background: 'var(--color-ok-100)', color: 'var(--color-ok-700)' }}>
          <div style={{ fontWeight: 600, fontSize: 16, marginBottom: 4 }}>Paiement réussi — {fmt(payment.amount)}</div>
          Votre {what} <strong>{ref}</strong> est payée. Merci !
          {payment.kind === 'order'
            ? ' Conservez la référence complète ci-dessous pour suivre la livraison dans « Suivi ».'
            : ' Un technicien vous rappelle pour confirmer le créneau.'}
          {payment.kind === 'order' && <div style={{ marginTop: 8, fontSize: 12, wordBreak: 'break-all' }}>Référence : {payment.ref}</div>}
        </div>
      )}

      {payment && !accepted && !failed && (
        <div className="notice">
          Paiement en cours de confirmation ({fmt(payment.amount)}). Si vous venez de valider sur votre téléphone, patientez quelques
          secondes : cette page se met à jour toute seule.
        </div>
      )}

      {failed && (
        <div className="notice" style={{ color: 'var(--color-accent-2-700)' }}>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>Le paiement n'a pas abouti.</div>
          Votre {what} <strong>{ref}</strong> est enregistrée mais n'est pas payée. Vous pouvez réessayer
          {payment.kind === 'order' ? ' ou payer à la livraison.' : ' ou payer après l\'intervention.'}
          <div style={{ marginTop: 10 }}>
            <button className="btn btn-primary" onClick={retry} disabled={retrying}>{retrying ? 'Ouverture…' : 'Réessayer le paiement'}</button>
          </div>
          {retryError && <div style={{ marginTop: 6 }}>La page de paiement n'a pas pu s'ouvrir. Réessayez plus tard.</div>}
        </div>
      )}

      <button className="btn btn-secondary" style={{ marginTop: 18 }} onClick={onClose}>Retour à la boutique</button>
    </section>
  );
}
