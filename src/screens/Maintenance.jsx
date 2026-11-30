import { useState } from 'react';
import { SERVICES, INTER_TYPES, SLOTS, COMMUNES, fmt } from '../data.js';
import { createMaintenanceRequest } from '../useMaintenance.js';
import { usePaymentEnabled, startOnlinePayment, isPaymentSandbox, ONLINE_PAYMENT, ONLINE_PAYMENT_NOTE } from '../usePayment.js';

const EMPTY = { name: '', phone: '', email: '', commune: COMMUNES[0], address: '' };

export default function Maintenance({ st, setInter, setSlot }) {
  const onlineEnabled = usePaymentEnabled();
  const [service, setService] = useState(SERVICES[0].name);
  const [equipment, setEquipment] = useState('');
  const [symptoms, setSymptoms] = useState('');
  const [customer, setCustomer] = useState(EMPTY);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);

  const selected = SERVICES.find((s) => s.name === service) || SERVICES[0];
  const setField = (f) => (e) => setCustomer((c) => ({ ...c, [f]: e.target.value }));

  const submit = async (payNow) => {
    setError(null);
    if (!customer.name.trim() || !customer.phone.trim()) {
      setError('Merci d\'indiquer votre nom et votre téléphone pour que le technicien vous rappelle.');
      return;
    }
    if (payNow && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email.trim())) {
      setError('Pour payer en ligne, indiquez une adresse email valide (le reçu de paiement y sera envoyé).');
      return;
    }
    if (st.inter === 'Sur site' && !customer.address.trim()) {
      setError('Merci d\'indiquer l\'adresse de l\'intervention sur site.');
      return;
    }
    setSubmitting(true);
    try {
      const id = await createMaintenanceRequest({
        service: selected.name,
        price: selected.price,
        interType: st.inter,
        slot: st.slot,
        equipment,
        symptoms,
        customer,
        paymentMethod: payNow ? ONLINE_PAYMENT : 'Après intervention'
      });
      if (payNow) {
        try {
          await startOnlinePayment('maintenance', id);
          return; // redirection vers CinetPay
        } catch {
          setDone({ id, paymentFailed: true });
          return;
        }
      }
      setDone({ id });
    } catch {
      setError("La demande n'a pas pu être envoyée. Vérifiez votre connexion et réessayez.");
    } finally {
      setSubmitting(false);
    }
  };

  if (done) {
    return (
      <section>
        <div className="notice" style={{ maxWidth: 560 }}>
          <div style={{ fontFamily: 'var(--font-heading)', fontWeight: 600, marginBottom: 4 }}>
            Demande reçue — ticket {String(done.id).slice(0, 8).toUpperCase()}
          </div>
          <div style={{ fontSize: 13 }}>
            {selected.name} · intervention {st.inter.toLowerCase()} · créneau {st.slot.toLowerCase()}.
            Un technicien vous rappelle au {customer.phone || 'numéro indiqué'} pour confirmer. Contact NG-Shop : +225 01 01 10 37 01.
          </div>
          {done.paymentFailed && (
            <div style={{ fontSize: 13, marginTop: 8, color: 'var(--color-accent-2-700)' }}>
              La page de paiement en ligne n'a pas pu s'ouvrir : vous réglerez après l'intervention.
            </div>
          )}
        </div>
        <button className="btn btn-secondary" style={{ marginTop: 14 }} onClick={() => { setDone(null); setCustomer(EMPTY); setEquipment(''); setSymptoms(''); }}>
          Nouvelle demande
        </button>
      </section>
    );
  }

  return (
    <section>
      <div style={{ maxWidth: 560, marginBottom: 28 }}>
        <h1 style={{ marginBottom: 10 }}>Demander un dépannage</h1>
        <p style={{ opacity: 0.75 }}>
          Choisissez le service, décrivez la panne et laissez vos coordonnées. Un technicien confirme le créneau sous deux heures ouvrées.
        </p>
      </div>
      <div className="split-layout" style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,0.85fr)', gap: 44, alignItems: 'start', maxWidth: 960 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 12, opacity: 0.7 }}>Service</div>
            {SERVICES.map((s) => (
              <button key={s.name} className={'choice-row' + (service === s.name ? ' active' : '')} onClick={() => setService(s.name)}>
                <span className="choice-dot" />
                <span style={{ flex: 1, textAlign: 'left' }}>{s.name}</span>
                <span style={{ fontWeight: 600 }}>{fmt(s.price)}</span>
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 12, opacity: 0.7 }}>Type d'intervention</div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {INTER_TYPES.map((t) => (
                <button key={t} className={'chip' + (st.inter === t ? ' active' : '')} onClick={() => setInter(t)}>{t}</button>
              ))}
            </div>
          </div>
          <div className="field">
            <label htmlFor="eq">Équipement concerné</label>
            <input id="eq" className="input" value={equipment} onChange={(e) => setEquipment(e.target.value)} placeholder="ex. Dell OptiPlex 7010 — poste comptabilité" />
          </div>
          <div className="field">
            <label htmlFor="pb">Symptômes</label>
            <textarea id="pb" className="input" value={symptoms} onChange={(e) => setSymptoms(e.target.value)} placeholder="Le poste s'éteint après 10 minutes, ventilateur bruyant depuis lundi." />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 12, opacity: 0.7 }}>Créneau souhaité</div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {SLOTS.map((s) => (
                <button key={s} className={'chip' + (st.slot === s ? ' active' : '')} onClick={() => setSlot(s)}>{s}</button>
              ))}
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="field">
              <label>Nom complet</label>
              <input className="input" value={customer.name} onChange={setField('name')} placeholder="Votre nom" />
            </div>
            <div className="field">
              <label>Téléphone</label>
              <input className="input" value={customer.phone} onChange={setField('phone')} placeholder="07 00 00 00 00" />
            </div>
            <div className="field" style={{ gridColumn: '1 / -1' }}>
              <label>Email {onlineEnabled ? '(obligatoire pour payer en ligne)' : '(facultatif)'}</label>
              <input className="input" type="email" value={customer.email} onChange={setField('email')} placeholder="vous@exemple.com" />
            </div>
            <div className="field">
              <label>Commune</label>
              <select className="input" value={customer.commune} onChange={setField('commune')}>
                {COMMUNES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Adresse {st.inter === 'Sur site' ? '' : '(facultatif)'}</label>
              <input className="input" value={customer.address} onChange={setField('address')} placeholder="Quartier, rue, repère" />
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            {onlineEnabled && (
              <button className="btn btn-primary" onClick={() => submit(true)} disabled={submitting}>
                {submitting ? 'Envoi…' : `Payer ${fmt(selected.price)} et envoyer`}
              </button>
            )}
            <button className={'btn ' + (onlineEnabled ? 'btn-secondary' : 'btn-primary')} onClick={() => submit(false)} disabled={submitting}>
              {submitting && !onlineEnabled ? 'Envoi…' : onlineEnabled ? 'Envoyer et payer après' : 'Envoyer la demande'}
            </button>
          </div>
          <span style={{ fontSize: 12, opacity: 0.6 }}>
            {onlineEnabled ? `${ONLINE_PAYMENT} : ${isPaymentSandbox() ? 'MODE TEST, aucun débit réel' : ONLINE_PAYMENT_NOTE}. ` : ''}Déplacement Abidjan inclus · hors pièces
          </span>
          {error && <div className="notice" style={{ color: 'var(--color-accent-2-700)' }}>{error}</div>}
        </div>
        <aside style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
          <div>
            <h5 style={{ marginBottom: 10 }}>Tarifs de référence</h5>
            <table className="table">
              <tbody>
                {SERVICES.map((s) => (
                  <tr key={s.name}><td>{s.name}</td><td style={{ textAlign: 'right', fontFamily: 'var(--font-heading)', fontWeight: 600, whiteSpace: 'nowrap' }}>{fmt(s.price)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <h5 style={{ marginBottom: 6 }}>Contrat PME</h5>
            <p style={{ fontSize: 13, opacity: 0.72 }}>
              Jusqu'à 15 postes, supervision à distance, deux passages mensuels et priorité d'intervention sous 4 h.
              Facturé mensuellement, résiliable à 30 jours.
            </p>
          </div>
        </aside>
      </div>
    </section>
  );
}
