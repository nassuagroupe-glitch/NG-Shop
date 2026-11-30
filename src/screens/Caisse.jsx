import { useState } from 'react';
import { PAYMENTS, fmt } from '../data.js';
import { useProducts } from '../useProducts.js';
import { useAuth } from '../useAuth.js';
import { recordSale, useSales } from '../useSales.js';
import LoginGate from '../components/LoginGate.jsx';

export default function Caisse(props) {
  const { user, ready, signIn } = useAuth();
  if (!ready) return <section><p style={{ opacity: 0.6 }}>Chargement…</p></section>;
  if (!user) {
    return <LoginGate signIn={signIn} title="Caisse" subtitle="Réservé au gérant. Connectez-vous pour encaisser des ventes en boutique." />;
  }
  return <CaisseConnectee {...props} />;
}

function CaisseConnectee({ st, setScan, addCode, incPos, decPos, removePos, setPay, cashOut, clearPos }) {
  const PRODUCTS = useProducts();
  const { sales } = useSales();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [lastSale, setLastSale] = useState(null);

  const posLines = st.posLines
    .map((l) => ({ ...l, p: PRODUCTS.find((x) => x.code === l.code) }))
    .filter((l) => l.p);
  const posTotal = posLines.reduce((a, l) => a + l.p.price * l.qty, 0);

  const q = st.scan.trim().toLowerCase();
  const suggestions = q
    ? PRODUCTS.filter((p) => (p.name + ' ' + p.code).toLowerCase().includes(q)).slice(0, 6)
    : [];

  const encaisser = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const result = await recordSale(posLines.map((l) => ({ id: l.p.id, qty: l.qty })), st.pay);
      setLastSale({ ...result, lines: posLines.map((l) => ({ name: l.p.name, qty: l.qty, price: l.p.price })), pay: st.pay, at: new Date() });
      cashOut();
    } catch {
      setError("La vente n'a pas pu être enregistrée. Vérifiez la connexion internet et réessayez.");
    } finally {
      setSubmitting(false);
    }
  };

  const totalJour = sales.reduce((a, s) => a + s.total, 0);

  return (
    <section>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 16, flexWrap: 'wrap', marginBottom: 22 }}>
        <h1 style={{ margin: 0 }}>Caisse — boutique</h1>
        <span className="tag tag-neutral">Aujourd'hui : {sales.length} vente{sales.length > 1 ? 's' : ''} · {fmt(totalJour)}</span>
      </div>
      <div className="split-layout" style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.5fr) minmax(0,1fr)', gap: 44, alignItems: 'start' }}>
        <div>
          <div className="field" style={{ maxWidth: 460, marginBottom: 8 }}>
            <label htmlFor="scan">Rechercher un article (nom ou référence)</label>
            <input
              id="scan"
              className="input"
              placeholder="ex. SSD, HP ProBook, NGS-3301"
              value={st.scan}
              autoComplete="off"
              onChange={(e) => setScan(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && suggestions.length > 0) addCode(suggestions[0].code);
              }}
            />
          </div>
          {suggestions.length > 0 && (
            <div className="pos-suggestions">
              {suggestions.map((p) => (
                <button key={p.id} className="pos-suggestion" onClick={() => addCode(p.code)}>
                  <span style={{ flex: 1, textAlign: 'left' }}>
                    <strong style={{ fontWeight: 600 }}>{p.name}</strong>
                    <span style={{ fontSize: 12, opacity: 0.55 }}> · {p.code} · {p.stock === 0 ? 'rupture' : p.stock + ' en stock'}</span>
                  </span>
                  <span style={{ fontWeight: 600 }}>{fmt(p.price)}</span>
                </button>
              ))}
            </div>
          )}
          {q && suggestions.length === 0 && (
            <p style={{ opacity: 0.6, fontSize: 13 }}>Aucun article ne correspond.</p>
          )}

          <table className="table" style={{ marginTop: 20 }}>
            <thead><tr><th>Article</th><th style={{ width: 120 }}>Qté</th><th style={{ textAlign: 'right' }}>Montant</th><th style={{ width: 36 }} /></tr></thead>
            <tbody>
              {posLines.map((l) => (
                <tr key={l.code}>
                  <td>
                    <span style={{ fontFamily: 'var(--font-heading)', fontWeight: 600 }}>{l.p.name}</span>{' '}
                    <span style={{ fontSize: 12, opacity: 0.5 }}>{l.p.code}</span>
                    {l.qty > l.p.stock && (
                      <div style={{ fontSize: 12, color: 'var(--color-accent-2-700)' }}>Stock enregistré : {l.p.stock}</div>
                    )}
                  </td>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <button className="btn btn-secondary" onClick={() => decPos(l.code)} style={{ width: 28, height: 28, padding: 0 }}>−</button>
                      <span style={{ minWidth: 16, textAlign: 'center' }}>{l.qty}</span>
                      <button className="btn btn-secondary" onClick={() => incPos(l.code)} style={{ width: 28, height: 28, padding: 0 }}>+</button>
                    </div>
                  </td>
                  <td style={{ textAlign: 'right' }}>{fmt(l.p.price * l.qty)}</td>
                  <td><button className="btn btn-ghost" onClick={() => removePos(l.code)} style={{ color: 'var(--color-accent-2-700)' }}>✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          {posLines.length === 0 && (
            <p style={{ opacity: 0.6, fontSize: 13, marginTop: 14 }}>Aucun article. Recherchez un produit ci-dessus puis touchez-le pour l'ajouter.</p>
          )}
        </div>

        <aside style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="pos-total">
            {posTotal.toLocaleString('fr-FR').replace(/[  ]/g, ' ')}
          </div>
          <div style={{ fontSize: 12, letterSpacing: '0.1em', textTransform: 'uppercase', opacity: 0.55 }}>Total à encaisser · FCFA</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 10 }}>
            {PAYMENTS.map((m) => (
              <button key={m.id} className={'choice-row' + (st.pay === m.id ? ' active' : '')} onClick={() => setPay(m.id)}>
                <span className="choice-dot" />
                <span style={{ flex: 1, textAlign: 'left' }}>{m.id}</span>
              </button>
            ))}
          </div>
          <button className="btn btn-primary btn-block" onClick={encaisser} disabled={posLines.length === 0 || submitting}>
            {submitting ? 'Enregistrement…' : 'Encaisser la vente'}
          </button>
          <button className="btn btn-secondary btn-block" onClick={clearPos} disabled={posLines.length === 0 || submitting}>Annuler la vente</button>
          {error && <div className="notice" style={{ color: 'var(--color-accent-2-700)' }}>{error}</div>}
          {lastSale && posLines.length === 0 && (
            <div className="notice receipt">
              <div style={{ fontWeight: 600, marginBottom: 6 }}>Vente enregistrée — {fmt(lastSale.total)}</div>
              <div style={{ fontSize: 12, opacity: 0.7, marginBottom: 8 }}>
                Ticket n° {String(lastSale.id).slice(0, 8)} · {lastSale.at.toLocaleString('fr-FR')} · {lastSale.pay}
              </div>
              {lastSale.lines.map((l, i) => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                  <span>{l.qty} × {l.name}</span><span>{fmt(l.qty * l.price)}</span>
                </div>
              ))}
              <button className="btn btn-secondary" style={{ marginTop: 10 }} onClick={() => window.print()}>Imprimer le ticket</button>
            </div>
          )}
        </aside>
      </div>

      {sales.length > 0 && (
        <div style={{ marginTop: 44 }}>
          <h5 style={{ marginBottom: 12 }}>Ventes en boutique aujourd'hui</h5>
          <table className="table">
            <thead><tr><th>Heure</th><th>Articles</th><th>Paiement</th><th style={{ textAlign: 'right' }}>Montant</th></tr></thead>
            <tbody>
              {sales.map((s) => (
                <tr key={s.id}>
                  <td>{new Date(s.created_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</td>
                  <td>{s.items.map((i) => `${i.qty} × ${i.name}`).join(', ')}</td>
                  <td>{s.payment_method}</td>
                  <td style={{ textAlign: 'right' }}>{fmt(s.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
