# NG-Shop

## Mise à jour automatique des pages produit et du sitemap

Les pages `/produit/...` et `sitemap.xml` sont générées **au build** (`scripts/prerender.mjs`) à partir du
catalogue Supabase. Pour qu'un produit ajouté, renommé, retiré ou changé de prix dans l'admin y apparaisse
sans déploiement manuel, `api/rebuild.js` compare le catalogue Supabase avec celui du site en ligne
(`/catalog-fingerprint.json`, écrit au build) et appelle un **Deploy Hook Vercel** uniquement s'ils diffèrent.
Un simple changement de quantité en stock ne déclenche rien (seule la rupture / le retour en stock compte).

Elle est appelée chaque nuit à 03:00 UTC (= heure d'Abidjan) par la tâche planifiée de `vercel.json`.

### Mise en place (une seule fois, dans Vercel)

1. **Project Settings > Git > Deploy Hooks** : créer un hook (nom `catalogue`, branche `main`) et copier son adresse.
2. **Project Settings > Environment Variables** (environnement **Production**) :
   - `VERCEL_DEPLOY_HOOK_URL` = l'adresse du hook ;
   - `CRON_SECRET` = une chaîne aléatoire d'au moins 32 caractères (Vercel l'envoie automatiquement
     à la tâche planifiée ; sans elle, `/api/rebuild` refuse tout appel).
3. Redéployer une fois pour que ces variables soient prises en compte.

### Tester sans rien déclencher

```powershell
curl.exe -H "Authorization: Bearer <CRON_SECRET>" "https://ng-shop-one.vercel.app/api/rebuild?dry=1"
```

Réponses : `{"changed":false,...}` (à jour), `{"changed":true,"dry":true,...}` (un redéploiement serait lancé),
`401` (secret incorrect), `502` (Supabase injoignable ou catalogue vide : rien n'est relancé).
Sans `?dry=1`, l'appel déclenche réellement le déploiement si le catalogue a changé.

### Mise à jour immédiate (facultatif)

Pour ne pas attendre la nuit : dans Supabase, **Database > Webhooks**, créer un webhook sur la table `products`
(événements Insert, Update, Delete) qui appelle `https://<votre-domaine>/api/rebuild` en `POST`, avec l'en-tête
`Authorization: Bearer <CRON_SECRET>`. Plusieurs modifications rapprochées peuvent alors lancer plusieurs
déploiements à la suite ; la tâche de nuit suffit pour un usage courant.

---

# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and Oxlint's TypeScript related rules in your project.
