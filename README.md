# Application Contrôle Matériel Médical & Maintien de Charge

Application PWA (Progressive Web App) développée en **Vue 3** avec **Vite**, couplée à un backend **Node.js Express**.

---

## 🎯 Fonctionnalités principales

1. **Contrôle Matériel Médical** :
   - Formulaires d'inspection dynamique selon le type d'intervention (*Standard*, *Domicile*, *SAV*).
   - Prise de photos via la caméra native (ensemble, étiquette, détails de casse).
   - Signature électronique sur écran tactile.
   - Génération et téléchargement de rapport PDF ou envoi direct par email au SAV.
   - Système de brouillons locaux hors-ligne via `localforage` (IndexedDB).

2. **Maintien de Charge des Batteries** :
   - Scan rapide du code-barres / QR ou saisie du n° de série.
   - Détection automatique :
     - **Appareil existant** : affichage du statut batterie (🟢 À jour, 🟠 Bientôt, 🔴 En retard), historique des recharges passées, et bouton rapide `⚡ Appareil chargé`.
     - **Premier scan** : création guidée en base (Type, Marque, Modèle, Catégorie Location/Démo, Périodicité 14j/30j/60j, Photo optionnelle) + première charge.
   - **Dashboard Parc Matériel** : filtres par catégorie, compteurs de retards, recherche textuelle.
   - **Notifications Web Push** : alertes automatiques sur smartphone et ordinateur lorsque la batterie doit être rechargée, répétées quotidiennement tant que l'appareil n'est pas branché.

---

## 🚀 Démarrage en développement local

### 1. Lancer l'API Backend
```bash
cd api
npm install
node server.js
```
*Le serveur démarre sur `http://localhost:3000`.*

### 2. Lancer le Frontend Vue 3
```bash
cd Retour-de-loc
npm install
npm run dev
```
*L'application s'ouvre sur `http://localhost:5173` et communique automatiquement avec l'API locale.*

---

## 📦 Déploiement en Production

### 1. Configuration de l'URL d'API
Par défaut, en production, l'application utilise l'URL définie dans [`src/utils/api.js`](src/utils/api.js).  
Vous pouvez la surcharger en créant un fichier `.env.production` à la racine de `Retour-de-loc` :
```env
VITE_API_URL=https://VOTRE-DOMAINE/chemin-api
```

### 2. Compilation du Frontend
```bash
npm run build
```
Le dossier `dist/` généré contient tous les fichiers statiques prêts à être hébergés (serveur web, Apache, Nginx, cPanel).

---

## ⏰ Mise en place Universelle de la Tâche Cron (Maintien de Charge)

Pour que les notifications push de rappel partent **automatiquement chaque matin**, même quand personne n'utilise l'application, un appel HTTP quotidien doit réveiller le serveur :

```text
GET ou POST  https://VOTRE-DOMAINE/chemin-api/push/check-now
```

### 📋 Choisissez la méthode adaptée à votre hébergement :

| Environnement | Méthode d'installation | Commande / Configuration |
| :--- | :--- | :--- |
| **cPanel / Plesk** | Menu *Tâches Cron* | `curl -s -L "https://VOTRE-DOMAINE/chemin-api/push/check-now" > /dev/null 2>&1` |
| **Linux (VPS / Dédié)** | `crontab -e` | `30 8 * * * curl -s -L "https://VOTRE-DOMAINE/chemin-api/push/check-now" > /dev/null 2>&1` |
| **Sans accès serveur** | [cron-job.org](https://cron-job.org) (Gratuit) | Créer un cronjob appelant l'URL tous les jours à 08h30 (Europe/Paris) |
| **GitHub Actions** | Workflow `.github/workflows/cron.yml` | Voir exemple complet dans [`api/README.md`](../api/README.md) |
| **Windows Server** | Planificateur de tâches | `powershell.exe -Command "Invoke-RestMethod -Uri 'https://VOTRE-DOMAINE/chemin-api/push/check-now'"` |

> 📖 **Consultez [`api/README.md`](../api/README.md)** pour le guide détaillé pas-à-pas avec captures d'écran et options avancées.

---

## 📱 Réception des Notifications Push sur Smartphone

* **Sur Android** (Chrome, Edge, Firefox, Samsung Internet) :  
  Fonctionne nativement dès que vous cliquez sur `🔔 Activer alertes`. Les notifications s'affichent écran verrouillé et app fermée.
* **Sur iPhone (iOS 16.4+)** :  
  Pour des raisons de sécurité Apple, vous devez obligatoirement :
  1. Ouvrir le site dans **Safari**.
  2. Cliquer sur l'icône de partage 📤 puis **« Sur l'écran d'accueil »**.
  3. Lancer l'application depuis cette nouvelle icône sur l'écran d'accueil et activer les notifications.
