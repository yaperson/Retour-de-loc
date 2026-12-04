# 📖 Guide de Mise en Place & d'Exploitation
**Application Contrôle Matériel, Rapports & Maintien de Charge (v2)**

---

## 1. Faut-il compiler (`build`) le projet ?

| Partie | Dossier | Build requis ? | Explication |
| :--- | :--- | :---: | :--- |
| **Frontend (PWA)** | `Retour-de-loc/` | **✅ OUI** (`npm run build`) | Génère le dossier statique `dist/` (HTML/CSS/JS optimisés + Service Worker `sw.js` pour le hors-ligne et les notifications Push). |
| **Backend (API)** | `api/` | **❌ NON (Aucun build)** | Écrit en **JavaScript pur** et utilise le moteur SQLite intégré nativement à **Node.js 22+** (`node:sqlite`). Il n'y a **aucun binaire C++ à compiler** sur le serveur ! |

> 💡 **Bon à savoir sur hébergement mutualisé (PlanetHoster N0C, cPanel, o2switch)** :  
> Comme toutes les dépendances de `api/package.json` sont 100 % JavaScript pur, un simple clic sur **« Run NPM Install »** dans votre panneau hébergeur (ou même l'envoi direct du dossier `api/node_modules` par FTP/FileZilla) fonctionne sur Windows comme sur Linux sans erreur d'architecture !

---

## 2. Déployer le Serveur API (`api/`)

### Étape 2.1 — Prérequis serveur
- Dans votre panneau d'hébergement (*Setup Node.js App* sur cPanel / PlanetHoster N0C, ou sur votre VPS), sélectionnez **Node.js version 22** (22.5 minimum) ou supérieure.
- Fichier de démarrage (*Application startup file*) : `server.js`

### Étape 2.2 — Fichiers à transférer sur le serveur
Envoyez le contenu du dossier `api/` dans le répertoire de votre application Node.js (ex : `/home/user/hopicile-tech/`) :
```text
api/
├── config/
│   └── business-profile.json   <-- Questions, types de matériels et catégories
├── db.js
├── kanbinouSync.js
├── log.js
├── notifications.js
├── package.json
├── package-lock.json
├── server.js
├── sqlite.js
└── .env                        <-- À créer à partir de .env.example
```
*(Le dossier `api/storage/` contenant la base `app.sqlite`, les photos `/uploads` et les PDF `/reports` sera créé automatiquement au premier démarrage).*

### Étape 2.3 — Configurer le fichier `api/.env`

Créez le fichier `.env` dans le dossier `api/` sur le serveur selon le profil du client :

#### Cas A : Client qui possède DÉJÀ Kanbinou (recommandé)
```env
# Clés Web Push VAPID (conservez les mêmes clés pour ne pas invalider les abonnements existants)
VAPID_PUBLIC_KEY=BD3SSctcsVsnXcS5_vBBj8f-QDHzuCRcF01jmYRhsq-Xb3Yd3AsmdXqZtkcix2Q9faIaWtQb_VgjGpVLI09lRP0
VAPID_PRIVATE_KEY=VOTRE_CLE_PRIVEE_VAPID
VAPID_MAILTO=mailto:contact@domaine-client.fr

# Envoi des rapports PDF par mail (en complément de l'archivage serveur automatique)
MAIL_HOST=ex4.mail.ovh.net
MAIL_PORT=587
MAIL_USER=contact@domaine-client.fr
MAIL_PASS=VOTRE_MOT_DE_PASSE_SMTP

# Mot de passe Admin local de secours
ADMIN_PASSWORD=UnMotDePasseDeSecoursFort

# 🔗 Connexion au Kanbinou du client (évite d'avoir 2 comptes Admin !)
KANBINOU_URL=https://kanbinou.domaine-client.fr
# Optionnel : uniquement si votre Kanbinou est en mode Cloud Multi-Agences, indiquez le slug/id de l'agence :
KANBINOU_AGENCY_ID=

# Profil métier actif (dans api/config/)
BUSINESS_PROFILE_FILE=business-profile.json
```

#### Cas B : Client autonome (SANS Kanbinou)
Laissez simplement `KANBINOU_URL=` vide. Le gérant utilisera le `ADMIN_PASSWORD` une seule fois pour déverrouiller son espace Admin.

### Étape 2.4 — Installer les dépendances & Démarrer
- **Via cPanel / PlanetHoster N0C** : cliquez sur **« Run NPM Install »** puis **« Restart »**.
- **Via SSH / VPS** :
  ```bash
  cd api
  npm ci --omit=dev
  node server.js   # (ou pm2 start server.js --name controle-api)
  ```
- **Vérification rapide** : ouvrez `https://VOTRE-DOMAINE/chemin-api/health` dans votre navigateur → vous devez voir `{"status":"ok", ...}`.

### Étape 2.5 — Configurer la Tâche Cron Quotidienne (Indispensable pour les Pushs)
Sous Phusion Passenger (hébergement mutualisé), Node.js se met en veille la nuit. Pour que les notifications partent **tous les matins à 08h30** même quand toutes les applications sont fermées :

1. Ouvrez le menu **Tâches Cron** de votre hébergement (cPanel / PlanetHoster / Plesk).
2. Planification : `30 8 * * *` *(Tous les jours à 08h30)*.
3. Commande :
   ```bash
   curl -s -L "https://VOTRE-DOMAINE/chemin-api/api/push/check-now" > /dev/null 2>&1
   ```
   *(Exemple Hopicile actuel : `curl -s -L "https://hopicile.r32-dev.fr/hopicile-tech/api/push/check-now" > /dev/null 2>&1`)*.

---

## 3. Compiler et Déployer le Frontend PWA (`Retour-de-loc/`)

1. **Définir l'URL de l'API** : créez ou vérifiez le fichier `.env.production` à la racine de `Retour-de-loc/` :
   ```env
   VITE_API_URL=https://VOTRE-DOMAINE/chemin-api
   ```
   *(Pour Hopicile, cette URL est déjà configurée par défaut dans `src/utils/api.js`)*.

2. **Compiler l'application sur votre PC** :
   ```bash
   cd Retour-de-loc
   npm run build
   ```

3. **Publier le dossier `dist/`** :
   - **Sur GitHub Pages** : un simple `git push` déclenche automatiquement `.github/workflows/deploy.yml`.
   - **Sur un hébergement web classique (sous-domaine HTTPS obligatoire pour la caméra et les Pushs)** : déposez tout le contenu généré dans `Retour-de-loc/dist/` à la racine web de votre sous-domaine.

---

## 4. Mise en Service chez un Client (Votre Check-list en 5 minutes)

Une fois le serveur et le frontend en ligne, voici la marche à suivre lors de la livraison au client :

### 1️⃣ Connexion unique du Gérant (Admin)
1. Ouvrez l'application et cliquez sur l'icône **`⚙️`** en haut à droite.
2. Connectez-vous :
   - **Client avec Kanbinou** : onglet *« 📌 Avec mon compte Kanbinou »* → le gérant entre son identifiant et mot de passe Kanbinou habituels.
   - **Client sans Kanbinou** : onglet *« 🔑 Mot de passe Admin local »* → saisissez `ADMIN_PASSWORD`.
3. **La session Admin est enregistrée sans expiration** : le gérant n'aura plus besoin de se reconnecter à chaque visite.

### 2️⃣ Création des accès équipe & Scopes (`UserA` → `P1, P2`)
1. Si lié à Kanbinou : cliquez sur **`📥 Importer équipe Kanbinou`** pour créer instantanément tous les profils des collaborateurs de l'agence. Sinon, cliquez sur **`➕ Nouvel accès collaborateur`**.
2. Cliquez sur **`✏️ Scopes`** sur chaque collaborateur pour définir :
   - Ses **catégories visibles** (ex : l'atelier voit `Location` + `Atelier`),
   - Ses **produits attitrés nominativement** (ex : cocher les fauteuils de démo `P1, P2` du commercial Julien → **seul Julien recevra les alertes batterie de `P1` et `P2`** !).
3. Si lié à Kanbinou : cliquez sur **`🔄 Synchro Parc → Kanbinou`** (par la suite, chaque ajout d'appareil, recharge ou rapport se synchronisera automatiquement dans le module *Ressources* de Kanbinou).

### 3️⃣ Enrôlement des téléphones de l'équipe (3 secondes par personne, 0 mot de passe)
1. Sur l'écran Admin, cliquez sur **`📱 QR Code`** en face du nom du technicien / commercial.
2. Avec son smartphone :
   - **Sur Android** : il flashe le QR Code avec son appareil photo → l'app s'ouvre déjà reliée à son nom ! Il clique sur **`🔔 Activer mes alertes`** (et peut installer l'application sur son écran d'accueil).
   - **Sur iPhone (iOS 16.4+)** :
     1. Ouvrir l'application dans **Safari**, cliquer sur **Partager 📤 → Sur l'écran d'accueil**.
     2. Ouvrir l'application depuis cette nouvelle icône sur l'écran d'accueil.
     3. Cliquer sur **`📱 QR Équipe`** en haut → flasher le QR Code de l'Admin (ou taper le code court `ACC-XXXXXX`), puis cliquer sur **`🔔 Activer mes alertes`**.
3. **C'est terminé !** Le technicien ne sera **jamais déconnecté** (sauf si l'Admin clique sur `🚫 Révoquer` le jour où ce salarié quitte l'entreprise).

---

## 5. Adapter l'Application à un Autre Métier / Usage

Aucune modification de code Vue.js n'est nécessaire pour décliner l'application (BTP, flotte automobile, parc informatique, événementiel...) :

1. Dupliquez `api/config/business-profile.json` vers un nouveau fichier, par exemple `api/config/profil-btp.json`.
2. Adaptez librement dans ce fichier JSON :
   - `appName`, `organizationName`, `defaultReportEmail`,
   - `categories` (ex : *Chantier*, *Dépôt*, *Location*),
   - `chargeIntervals` (ex : *7j*, *30j*, *90j*),
   - `equipmentTypes` (icône, nom, présence batterie, liste des sous-éléments à inspecter),
   - `inspectionModes` et `questionSets` (questions Oui/Non ou états).
3. Dans `api/.env`, indiquez :
   ```env
   BUSINESS_PROFILE_FILE=profil-btp.json
   ```
4. Redémarrez l'API : tous les smartphones connectés récupèrent automatiquement les nouveaux formulaires, types et tableaux PDF au prochain chargement (et les anciens rapports conservés gardent leurs questions d'origine !).

---

## 6. Sauvegarde & Maintenance

Toute la vie de l'application côté serveur tient dans **un seul dossier** à sauvegarder régulièrement :
```text
api/storage/
├── app.sqlite      <-- Base de données complète (appareils, logs de charge, accès QR, index des rapports)
├── uploads/        <-- Photos compressées des appareils (~80 Ko / image)
└── reports/        <-- Tous les rapports PDF officiels archivés
```
Copier ce dossier `api/storage/` suffit à sauvegarder ou migrer 100 % des données d'un client vers un autre serveur.
