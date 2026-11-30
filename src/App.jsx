import { useEffect, useState } from 'react';
import { useShop } from './useShop.js';
import { cartTotal } from './data.js';
import { useProducts } from './useProducts.js';
import TopBar from './components/TopBar.jsx';
import Header from './components/Header.jsx';
import NavBar from './components/NavBar.jsx';
import TrustStrip from './components/TrustStrip.jsx';
import WhatsAppButton from './components/WhatsAppButton.jsx';
import Boutique from './screens/Boutique.jsx';
import Produit from './screens/Produit.jsx';
import Panier from './screens/Panier.jsx';
import Maintenance from './screens/Maintenance.jsx';
import Suivi from './screens/Suivi.jsx';
import Caisse from './screens/Caisse.jsx';
import Dashboard from './screens/Dashboard.jsx';
import Compte from './screens/Compte.jsx';
import PaiementResultat from './screens/PaiementResultat.jsx';

export default function App() {
  const shop = useShop();
  const { st } = shop;
  const products = useProducts();
  // retour de la page de paiement CinetPay : /?paiement=<transaction>
  const [paymentTx, setPaymentTx] = useState(() => new URLSearchParams(window.location.search).get('paiement'));
  useEffect(() => {
    if (paymentTx) window.history.replaceState(null, '', '/');
  }, [paymentTx]);
  const cartCount = Object.values(st.cart).reduce((a, b) => a + b, 0);

  return (
    <div className="app-shell">
      <TopBar />
      <Header st={st} setQ={shop.setQ} go={shop.go} setRole={shop.setRole} cartCount={cartCount} cartAmount={cartTotal(st.cart, products)} />
      <NavBar st={st} go={shop.go} cartCount={cartCount} />
      <main className="screen">
        {paymentTx && <PaiementResultat transactionId={paymentTx} onClose={() => { setPaymentTx(null); shop.go('boutique'); }} />}
        {!paymentTx && st.screen === 'boutique' && (
          <Boutique st={st} setCat={shop.setCat} setQ={shop.setQ} openProduct={shop.openProduct} addToCart={shop.addToCart} go={shop.go} />
        )}
        {!paymentTx && st.screen === 'produit' && <Produit st={st} go={shop.go} addToCart={shop.addToCart} />}
        {!paymentTx && st.screen === 'panier' && (
          <Panier st={st} go={shop.go} incCart={shop.incCart} decCart={shop.decCart} removeCart={shop.removeCart} setPay={shop.setPay} clearCart={shop.clearCart} />
        )}
        {!paymentTx && st.screen === 'maintenance' && (
          <Maintenance st={st} setInter={shop.setInter} setSlot={shop.setSlot} sendRequest={shop.sendRequest} go={shop.go} />
        )}
        {!paymentTx && st.screen === 'suivi' && <Suivi st={st} advanceStep={shop.advanceStep} />}
        {!paymentTx && st.screen === 'caisse' && (
          <Caisse st={st} setScan={shop.setScan} addCode={shop.addCode} incPos={shop.incPos} decPos={shop.decPos} removePos={shop.removePos} setPay={shop.setPay} cashOut={shop.cashOut} clearPos={shop.clearPos} />
        )}
        {!paymentTx && st.screen === 'dashboard' && <Dashboard />}
        {!paymentTx && st.screen === 'compte' && <Compte />}
      </main>
      <TrustStrip />
      <WhatsAppButton />
    </div>
  );
}
