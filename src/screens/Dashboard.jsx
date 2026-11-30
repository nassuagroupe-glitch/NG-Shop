import { useState } from 'react';
import { fmt } from '../data.js';
import { useAllProducts } from '../useProducts.js';
import { useSales, startOfToday } from '../useSales.js';
import LoginGate from '../components/LoginGate.jsx';
import AdminProduits from './AdminProduits.jsx';
import { StockInline } from './Boutique.jsx';
import { useAuth } from '../useAuth.js';
import { useOrdersList, updateOrderStatus } from '../useOrders.js';
import { useReviewsModeration, approveReview, deleteReview } from '../useReviews.js';
import Stars from '../components/Stars.jsx';
import { useMaintenanceList, updateMaintenanceStatus, MAINTENANCE_STATUSES } from '../useMaintenance.js';

function PayBadge({ status }) {
  const s = status || 'À la livraison';
  const tone = s === 'Payée' ? 'ok' : s === 'Échec du paiement' ? 'danger' : '';
  return <span className={'stock-inline' + (tone ? ' tone-' + tone : '')} style={{ whiteSpace: 'nowrap', fontSize: 12 }}>{s}</span>;
}

const ORDER_STATUSES = ['Nouvelle', 'En préparation', 'En livraison', 'Livrée', 'Annulée'];

const TABS = [
  { id: 'apercu', label: "Vue d'ensemble" },
  { id: 'produits', label: 'Produits' }
];

export default function Dashboard() {
  const { user, ready, signIn, signOutUser } = useAuth();
  if (!ready) return <section><p style={{ opacity: 0.6 }}>Chargement…</p></section>;
  if (!user) return <LoginGate signIn={signIn} />;
  return <DashboardConnecte signOutUser={signOutUser} />;
}

function DashboardConnecte({ signOutUser }) {
  const [tab, setTab] = useState('apercu');
  return (
    <section>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 12 }}>
        <h1 style={{ marginBottom: 6 }}>Tableau de bord</h1>
        <button className="btn btn-ghost" onClick={signOutUser}>Se déconnecter</button>
      </div>
      <div style={{ opacity: 0.65, fontSize: 14, marginBottom: 20 }}>
        {new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
      </div>
      <div className="admin-tabs">
        {TABS.map((t) => (
          <button key={t.id} className={'admin-tab' + (tab === t.id ? ' active' : '')} onClick={() => setTab(t.id)}>{t.label}</button>
        ))}
      </div>
      {tab === 'apercu' ? <Apercu goProducts={() => setTab('produits')} /> : <AdminProduits />}
    </section>
  );
}

function Apercu({ goProducts }) {
  const { orders, loading } = useOrdersList();
  const { reviews, loading: reviewsLoading } = useReviewsModeration();
  const { sales } = useSales();
  const products = useAllProducts();
  const pendingReviews = reviews.filter((r) => !r.approved);

  const today = startOfToday();
  const ordersToday = orders.filter((o) => new Date(o.created_at) >= today && o.status !== 'Annulée');
  const caisseToday = sales.reduce((a, s) => a + s.total, 0);
  const enLigneToday = ordersToday.reduce((a, o) => a + Number(o.total), 0);
  const openOrders = orders.filter((o) => ['Nouvelle', 'En préparation', 'En livraison'].includes(o.status));
  const visibles = products.filter((p) => p.visible);
  const rupture = visibles.filter((p) => p.stock === 0);
  const lowStock = visibles.filter((p) => p.stock <= 4).sort((a, b) => a.stock - b.stock);

  const kpis = [
    { value: fmt(caisseToday + enLigneToday), label: 'Ventes du jour', delta: `Caisse ${fmt(caisseToday)} (${sales.length} ticket${sales.length > 1 ? 's' : ''}) · en ligne ${fmt(enLigneToday)}` },
    { value: String(ordersToday.length), label: 'Commandes en ligne du jour', delta: `${openOrders.length} à traiter au total` },
    { value: String(rupture.length), label: 'Produits en rupture', delta: `${lowStock.length - rupture.length} en stock faible (4 ou moins)` }
  ];

  return (
    <>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 34, maxWidth: 900, marginBottom: 48 }}>
        {kpis.map((k) => (
          <div key={k.label}>
            <div className="kpi-value">{k.value}</div>
            <div style={{ fontSize: 11, letterSpacing: '0.1em', textTransform: 'uppercase', opacity: 0.6, marginTop: 12 }}>{k.label}</div>
            <div style={{ fontSize: 13, opacity: 0.7, marginTop: 2 }}>{k.delta}</div>
          </div>
        ))}
      </div>
      <div className="split-layout" style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.4fr) minmax(0,1fr)', gap: 44, alignItems: 'start' }}>
        <div>
          <h5 style={{ marginBottom: 12 }}>Commandes en ligne</h5>
          {loading ? (
            <div style={{ opacity: 0.6, fontSize: 14 }}>Chargement…</div>
          ) : orders.length === 0 ? (
            <div style={{ opacity: 0.6, fontSize: 14 }}>Aucune commande pour le moment.</div>
          ) : (
            <table className="table">
              <thead><tr><th>Réf.</th><th>Client</th><th>Téléphone</th><th>Commune</th><th style={{ textAlign: 'right' }}>Montant</th><th>Paiement</th><th>Statut</th></tr></thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td style={{ fontFamily: 'var(--font-heading)', fontWeight: 600 }}>{o.id.slice(0, 8)}</td>
                    <td>{o.customer?.name}</td>
                    <td>{o.customer?.phone}</td>
                    <td>{o.customer?.commune}</td>
                    <td style={{ textAlign: 'right' }}>{fmt(Number(o.total))}</td>
                    <td><PayBadge status={o.payment_status} /><div style={{ fontSize: 11, opacity: 0.55 }}>{o.payment_method}</div></td>
                    <td>
                      <select
                        className="input"
                        style={{ padding: '4px 8px', fontSize: 13 }}
                        value={o.status}
                        onChange={(e) => updateOrderStatus(o.id, e.target.value)}
                      >
                        {ORDER_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <aside>
          <h5 style={{ marginBottom: 12 }}>Stock à surveiller</h5>
          {lowStock.length === 0 && <div style={{ opacity: 0.6, fontSize: 14 }}>Aucun produit en stock faible.</div>}
          {lowStock.slice(0, 12).map((p) => (
            <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'baseline', paddingBottom: 12 }}>
              <div>
                <div className="mini-heading">{p.name}</div>
                <div style={{ fontSize: 12, opacity: 0.55 }}>réf. {p.code}</div>
              </div>
              <StockInline p={p} />
            </div>
          ))}
          {lowStock.length > 12 && <div style={{ fontSize: 13, opacity: 0.6 }}>… et {lowStock.length - 12} autres</div>}
          <button className="btn btn-secondary" style={{ marginTop: 10 }} onClick={goProducts}>Mettre à jour les stocks</button>
        </aside>
      </div>

      <MaintenanceSection />

      <div style={{ marginTop: 48 }}>
        <h5 style={{ marginBottom: 12 }}>Avis clients à modérer {pendingReviews.length > 0 && `(${pendingReviews.length})`}</h5>
        {reviewsLoading ? (
          <div style={{ opacity: 0.6, fontSize: 14 }}>Chargement…</div>
        ) : pendingReviews.length === 0 ? (
          <div style={{ opacity: 0.6, fontSize: 14 }}>Aucun avis en attente de validation.</div>
        ) : (
          <table className="table">
            <thead><tr><th>Produit</th><th>Client</th><th>Note</th><th>Commentaire</th><th style={{ width: 160 }} /></tr></thead>
            <tbody>
              {pendingReviews.map((r) => {
                const product = products.find((p) => p.id === r.product_id);
                return (
                  <tr key={r.id}>
                    <td style={{ fontFamily: 'var(--font-heading)', fontWeight: 600 }}>{product ? product.name : r.product_id}</td>
                    <td>{r.customer_name}</td>
                    <td><Stars value={r.rating} size={13} /></td>
                    <td style={{ maxWidth: 260 }}>{r.comment}</td>
                    <td>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button className="btn btn-primary" style={{ padding: '4px 10px', fontSize: 13 }} onClick={() => approveReview(r.id)}>Approuver</button>
                        <button className="btn btn-ghost" style={{ padding: '4px 10px', fontSize: 13, color: 'var(--color-accent-2-700)' }} onClick={() => deleteReview(r.id)}>Rejeter</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

function MaintenanceSection() {
  const { requests, loading } = useMaintenanceList();
  return (
    <div style={{ marginTop: 48 }}>
      <h5 style={{ marginBottom: 12 }}>Demandes de maintenance</h5>
      {loading ? (
        <div style={{ opacity: 0.6, fontSize: 14 }}>Chargement…</div>
      ) : requests.length === 0 ? (
        <div style={{ opacity: 0.6, fontSize: 14 }}>Aucune demande pour le moment.</div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="table">
            <thead><tr><th>Date</th><th>Client</th><th>Service</th><th>Panne</th><th>Paiement</th><th>Statut</th></tr></thead>
            <tbody>
              {requests.map((r) => (
                <tr key={r.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{new Date(r.created_at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</td>
                  <td>
                    <div>{r.customer?.name}</div>
                    <div style={{ fontSize: 12, opacity: 0.6 }}>{r.customer?.phone} · {r.customer?.commune}{r.customer?.address ? ' — ' + r.customer.address : ''}</div>
                  </td>
                  <td>
                    <div>{r.service}</div>
                    <div style={{ fontSize: 12, opacity: 0.6 }}>{r.inter_type} · {r.slot} · {fmt(r.price)}</div>
                  </td>
                  <td style={{ maxWidth: 240, fontSize: 13 }}>{[r.equipment, r.symptoms].filter(Boolean).join(' — ') || '—'}</td>
                  <td><PayBadge status={r.payment_status} /><div style={{ fontSize: 11, opacity: 0.55 }}>{r.payment_method}</div></td>
                  <td>
                    <select className="input" style={{ padding: '4px 8px', fontSize: 13 }} value={r.status} onChange={(e) => updateMaintenanceStatus(r.id, e.target.value)}>
                      {MAINTENANCE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
