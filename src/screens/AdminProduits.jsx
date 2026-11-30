import { useMemo, useState } from 'react';
import { fmt } from '../data.js';
import {
  useAllProducts, isCatalogFromDatabase, createProduct, updateProduct, deleteProduct,
  setProductStock, setProductVisible, uploadProductImage
} from '../useProducts.js';

const EMPTY = { name: '', cat: '', price: '', stock: '', code: '', image: null, blurb: '', specs: [], visible: true };

function nextCode(products) {
  const max = products.reduce((m, p) => {
    const n = parseInt(String(p.code).replace(/\D/g, ''), 10);
    return Number.isFinite(n) && n > m ? n : m;
  }, 0);
  return 'NGS-' + (max + 1);
}

export default function AdminProduits() {
  const products = useAllProducts();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('Toutes');
  const [editing, setEditing] = useState(null); // null | 'new' | product id
  const [notice, setNotice] = useState(null);

  const cats = useMemo(() => [...new Set(products.map((p) => p.cat))].sort((a, b) => a.localeCompare(b, 'fr')), [products]);
  const needle = q.trim().toLowerCase();
  const list = products.filter(
    (p) => (cat === 'Toutes' || p.cat === cat) && (!needle || (p.name + ' ' + p.code).toLowerCase().includes(needle))
  );

  if (!isCatalogFromDatabase()) {
    return (
      <div className="notice" style={{ maxWidth: 640 }}>
        La gestion des produits n'est pas encore activée : le script <strong>supabase-admin.sql</strong> doit d'abord être
        exécuté une fois dans Supabase (SQL Editor → Run). Le site continue d'afficher le catalogue actuel en attendant.
      </div>
    );
  }

  if (editing) {
    const current = editing === 'new' ? { ...EMPTY, code: nextCode(products) } : products.find((p) => p.id === editing);
    return (
      <ProductForm
        key={editing}
        initial={current}
        isNew={editing === 'new'}
        cats={cats}
        products={products}
        onCancel={() => setEditing(null)}
        onSaved={(msg) => { setEditing(null); setNotice(msg); }}
      />
    );
  }

  return (
    <div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 16 }}>
        <div className="field" style={{ flex: '1 1 240px', maxWidth: 360 }}>
          <label>Rechercher</label>
          <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom ou référence" />
        </div>
        <div className="field" style={{ flex: '0 1 220px' }}>
          <label>Catégorie</label>
          <select className="input" value={cat} onChange={(e) => setCat(e.target.value)}>
            <option>Toutes</option>
            {cats.map((c) => <option key={c}>{c}</option>)}
          </select>
        </div>
        <button className="btn btn-primary" onClick={() => { setNotice(null); setEditing('new'); }}>+ Ajouter un produit</button>
      </div>
      {notice && <div className="notice" style={{ marginBottom: 14 }}>{notice}</div>}
      <div style={{ fontSize: 13, opacity: 0.6, marginBottom: 8 }}>{list.length} produit{list.length > 1 ? 's' : ''}</div>
      <div style={{ overflowX: 'auto' }}>
        <table className="table admin-table">
          <thead>
            <tr><th style={{ width: 56 }} /><th>Produit</th><th style={{ textAlign: 'right' }}>Prix</th><th style={{ width: 130 }}>Stock</th><th>En boutique</th><th /></tr>
          </thead>
          <tbody>
            {list.map((p) => <ProductRow key={p.id + ":" + p.stock} p={p} onEdit={() => { setNotice(null); setEditing(p.id); }} />)}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ProductRow({ p, onEdit }) {
  const [stock, setStock] = useState(String(p.stock));
  const [busy, setBusy] = useState(false);
  const dirty = stock !== String(p.stock);

  const saveStock = async () => {
    setBusy(true);
    try { await setProductStock(p.id, stock); } finally { setBusy(false); }
  };

  return (
    <tr style={{ opacity: p.visible ? 1 : 0.55 }}>
      <td><div className="admin-thumb">{p.image ? <img src={p.image} alt="" /> : '—'}</div></td>
      <td>
        <div style={{ fontFamily: 'var(--font-heading)', fontWeight: 600 }}>{p.name}</div>
        <div style={{ fontSize: 12, opacity: 0.55 }}>{p.cat} · réf. {p.code}</div>
      </td>
      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{fmt(p.price)}</td>
      <td>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input
            className="input"
            type="number"
            min="0"
            inputMode="numeric"
            value={stock}
            onChange={(e) => setStock(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && dirty) saveStock(); }}
            style={{ width: 70, padding: '4px 8px', color: Number(stock) === 0 ? 'var(--color-accent-2-700)' : undefined }}
          />
          {dirty && <button className="btn btn-primary" style={{ padding: '4px 8px', fontSize: 12 }} disabled={busy} onClick={saveStock}>OK</button>}
        </div>
      </td>
      <td>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13, cursor: 'pointer' }}>
          <input type="checkbox" checked={p.visible} onChange={(e) => setProductVisible(p.id, e.target.checked)} />
          {p.visible ? 'Visible' : 'Masqué'}
        </label>
      </td>
      <td><button className="btn btn-secondary" style={{ padding: '4px 12px', fontSize: 13 }} onClick={onEdit}>Modifier</button></td>
    </tr>
  );
}

function ProductForm({ initial, isNew, cats, products, onCancel, onSaved }) {
  const [form, setForm] = useState({
    ...initial,
    price: String(initial.price ?? ''),
    stock: String(initial.stock ?? ''),
    specs: (initial.specs || []).map((s) => ({ ...s }))
  });
  const [newCat, setNewCat] = useState(initial.cat && !cats.includes(initial.cat) ? initial.cat : '');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState(null);

  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  const catValue = form.cat === '__new' ? newCat : form.cat;

  const onPhoto = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const url = await uploadProductImage(file);
      setForm((f) => ({ ...f, image: url }));
    } catch {
      setError("La photo n'a pas pu être envoyée. Réessayez avec une autre image.");
    } finally {
      setUploading(false);
    }
  };

  const setSpec = (i, key) => (e) => setForm((f) => {
    const specs = f.specs.slice();
    specs[i] = { ...specs[i], [key]: e.target.value };
    return { ...f, specs };
  });

  const save = async (e) => {
    e.preventDefault();
    setError(null);
    const payload = { ...form, cat: catValue };
    if (!payload.name.trim() || !payload.cat.trim() || !payload.code.trim() || payload.price === '') {
      setError('Le nom, la catégorie, la référence et le prix sont obligatoires.');
      return;
    }
    if (products.some((p) => p.code.toLowerCase() === payload.code.trim().toLowerCase() && p.id !== initial.id)) {
      setError('Cette référence est déjà utilisée par un autre produit.');
      return;
    }
    setSaving(true);
    try {
      if (isNew) await createProduct(payload); else await updateProduct(initial.id, payload);
      onSaved(isNew ? `« ${payload.name} » a été ajouté à la boutique.` : `« ${payload.name} » a été mis à jour.`);
    } catch {
      setError("L'enregistrement a échoué. Vérifiez la connexion internet et réessayez.");
      setSaving(false);
    }
  };

  const remove = async () => {
    setSaving(true);
    try {
      await deleteProduct(initial.id);
      onSaved(`« ${initial.name} » a été supprimé.`);
    } catch {
      setError('La suppression a échoué.');
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} style={{ maxWidth: 820 }}>
      <button type="button" className="btn btn-ghost" onClick={onCancel} style={{ paddingLeft: 0, marginBottom: 12 }}>← Retour à la liste</button>
      <h3 style={{ marginBottom: 18 }}>{isNew ? 'Nouveau produit' : 'Modifier le produit'}</h3>

      <div className="admin-form-grid">
        <div className="admin-photo-box">
          <div className="photo" style={{ aspectRatio: '4/3' }}>
            {form.image ? <img src={form.image} alt="" /> : 'Aucune photo'}
          </div>
          <label className="btn btn-secondary btn-block" style={{ marginTop: 10, cursor: 'pointer' }}>
            {uploading ? 'Envoi de la photo…' : form.image ? 'Changer la photo' : 'Ajouter une photo'}
            <input type="file" accept="image/*" onChange={onPhoto} style={{ display: 'none' }} disabled={uploading} />
          </label>
          {form.image && (
            <button type="button" className="btn btn-ghost btn-block" onClick={() => setForm((f) => ({ ...f, image: null }))}>Retirer la photo</button>
          )}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, alignContent: 'start' }}>
          <div className="field" style={{ gridColumn: '1 / -1' }}>
            <label>Nom du produit *</label>
            <input className="input" value={form.name} onChange={set('name')} />
          </div>
          <div className="field">
            <label>Catégorie *</label>
            <select className="input" value={cats.includes(form.cat) ? form.cat : form.cat ? '__new' : ''} onChange={set('cat')}>
              <option value="" disabled>Choisir…</option>
              {cats.map((c) => <option key={c} value={c}>{c}</option>)}
              <option value="__new">+ Nouvelle catégorie…</option>
            </select>
          </div>
          <div className="field">
            <label>Référence *</label>
            <input className="input" value={form.code} onChange={set('code')} />
          </div>
          {form.cat === '__new' || (form.cat && !cats.includes(form.cat)) ? (
            <div className="field" style={{ gridColumn: '1 / -1' }}>
              <label>Nom de la nouvelle catégorie</label>
              <input className="input" value={newCat} onChange={(e) => { setNewCat(e.target.value); setForm((f) => ({ ...f, cat: '__new' })); }} />
            </div>
          ) : null}
          <div className="field">
            <label>Prix (FCFA) *</label>
            <input className="input" type="number" min="0" inputMode="numeric" value={form.price} onChange={set('price')} />
          </div>
          <div className="field">
            <label>Stock</label>
            <input className="input" type="number" min="0" inputMode="numeric" value={form.stock} onChange={set('stock')} />
          </div>
          <div className="field" style={{ gridColumn: '1 / -1' }}>
            <label>Description</label>
            <textarea className="input" rows={3} value={form.blurb} onChange={set('blurb')} />
          </div>
          <label style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}>
            <input type="checkbox" checked={form.visible} onChange={(e) => setForm((f) => ({ ...f, visible: e.target.checked }))} />
            Visible dans la boutique
          </label>
        </div>
      </div>

      <h5 style={{ margin: '24px 0 10px' }}>Caractéristiques</h5>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {form.specs.map((s, i) => (
          <div key={i} style={{ display: 'flex', gap: 8 }}>
            <input className="input" style={{ flex: '0 1 200px' }} placeholder="ex. Mémoire" value={s.k} onChange={setSpec(i, 'k')} />
            <input className="input" style={{ flex: 1 }} placeholder="ex. 16 Go DDR4" value={s.v} onChange={setSpec(i, 'v')} />
            <button type="button" className="btn btn-ghost" style={{ color: 'var(--color-accent-2-700)' }}
              onClick={() => setForm((f) => ({ ...f, specs: f.specs.filter((_, j) => j !== i) }))}>✕</button>
          </div>
        ))}
        <button type="button" className="btn btn-secondary" style={{ alignSelf: 'flex-start' }}
          onClick={() => setForm((f) => ({ ...f, specs: [...f.specs, { k: '', v: '' }] }))}>+ Ajouter une caractéristique</button>
      </div>

      {error && <div className="notice" style={{ marginTop: 16, color: 'var(--color-accent-2-700)' }}>{error}</div>}

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 24, alignItems: 'center' }}>
        <button className="btn btn-primary" type="submit" disabled={saving || uploading}>{saving ? 'Enregistrement…' : 'Enregistrer'}</button>
        <button className="btn btn-secondary" type="button" onClick={onCancel} disabled={saving}>Annuler</button>
        {!isNew && (
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
            {confirmDelete ? (
              <>
                <span style={{ fontSize: 13 }}>Supprimer définitivement ?</span>
                <button type="button" className="btn btn-primary" style={{ background: 'var(--color-accent-2)', borderColor: 'var(--color-accent-2)' }} onClick={remove} disabled={saving}>Oui, supprimer</button>
                <button type="button" className="btn btn-ghost" onClick={() => setConfirmDelete(false)}>Non</button>
              </>
            ) : (
              <button type="button" className="btn btn-ghost" style={{ color: 'var(--color-accent-2-700)' }} onClick={() => setConfirmDelete(true)}>Supprimer le produit</button>
            )}
          </div>
        )}
      </div>
      {!isNew && (
        <p style={{ fontSize: 12, opacity: 0.6, marginTop: 10 }}>
          Astuce : pour retirer temporairement un produit sans le perdre, décochez plutôt « Visible dans la boutique ».
        </p>
      )}
    </form>
  );
}
