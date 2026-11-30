import { useState } from 'react';

export default function LoginGate({ signIn, title = 'Tableau de bord', subtitle = 'Réservé au gérant. Connectez-vous pour continuer.' }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await signIn(email, password);
    } catch {
      setError('Identifiants incorrects.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section>
      <h1 style={{ marginBottom: 6 }}>{title}</h1>
      <div style={{ opacity: 0.65, fontSize: 14, marginBottom: 30 }}>{subtitle}</div>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 360 }}>
        <div className="field">
          <label>Email</label>
          <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="field">
          <label>Mot de passe</label>
          <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <button className="btn btn-primary" type="submit" disabled={submitting}>
          {submitting ? 'Connexion…' : 'Se connecter'}
        </button>
        {error && <div className="notice" style={{ color: 'var(--color-accent-2-700)' }}>{error}</div>}
      </form>
    </section>
  );
}
