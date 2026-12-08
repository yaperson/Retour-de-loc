<script setup>
import { ref, computed, onMounted } from 'vue'
import localforage from 'localforage'
import QRCode from 'qrcode'
import { useAuthStore } from '../stores/auth'
import { useConfigStore } from '../stores/config'
import {
  DEFAULT_API_BASE,
  getApiBase,
  directBrowserKanbinouLogin,
  directBrowserKanbinouSelectAgency,
  fetchAdminUsers,
  createAdminUser,
  updateAdminUser,
  revokeAdminUser,
  fetchDevices,
  importKanbinouTeamRequest,
  fetchKanbinouResourcesPayload,
  syncKanbinouResourcesRequest,
  importExternalCatalogRequest
} from '../utils/api'

const authStore = useAuthStore()
const configStore = useConfigStore()

// Connexion Admin (1 seule fois -> session permanente !)
const loginTab = ref(authStore.kanbinouConfiguredOnServer ? 'kanbinou' : 'local')
const loginForm = ref({
  kanbinouInviteLink: '',
  kanbinouUrl: authStore.defaultKanbinouUrl || 'https://app.kanbinou.fr',
  username: '',
  password: '',
  agencyId: '',
  localPassword: ''
})
const pendingAgencies = ref([])
const pendingSelectionToken = ref('')
const pendingKanbinouBaseUrl = ref('')
const selectedAgencyChoice = ref('')

const loginError = ref('')
const isLoggingIn = ref(false)

// Données Admin
const users = ref([])
const allDevices = ref([])
const adminDeviceSearch = ref('')
const isLoadingData = ref(false)
const isImportingProducts = ref(false)
const feedback = ref({ type: '', text: '' })
let feedbackTimer = null

// Création / Édition d'un collaborateur & ses scopes
const showUserEditor = ref(false)
const editingUserId = ref(null)
const deviceFilterText = ref('')
const userForm = ref({
  name: '',
  role: 'operator',
  seeAll: false,
  categories: ['Location'],
  assignedSerials: []
})

// Modale QR Code d'accès à montrer au collaborateur
const qrModalUser = ref(null)
const qrDataUrl = ref('')
const qrEnrollLink = ref('')

const showBanner = (text, type = 'success') => {
  if (feedbackTimer) clearTimeout(feedbackTimer)
  feedback.value = { text, type }
  feedbackTimer = setTimeout(() => {
    feedback.value = { text: '', type: '' }
  }, type === 'error' ? 10000 : 6500)
}

const showAutoImportBannerIfPresent = () => {
  const ai = authStore.lastAutoImport
  if (!ai) return
  if (ai.productsTotal > 0) {
    showBanner(
      `✅ Connecté à Kanbinou : ${ai.productsTotal} produit(s) synchronisés dans votre Parc (${ai.productsImported} nouveau(x)) !`,
      'success'
    )
  } else if (ai.productsNote) {
    showBanner(`ℹ️ Connecté à Kanbinou — ${ai.productsNote}`, 'error')
  }
}

const finishBrowserKanbinouSession = async (baseUrl, token, userObj) => {
  if (userObj?.role !== 'admin') {
    throw new Error("Ce compte Kanbinou n'a pas le rôle Administrateur sur cette agence.")
  }
  await authStore.loginAdmin(
    {
      mode: 'kanbinou_token',
      kanbinouUrl: baseUrl,
      kanbinouJwt: token,
      user: userObj
    },
    { url: baseUrl, jwt: token }
  )
  pendingAgencies.value = []
  pendingSelectionToken.value = ''
  await loadAdminDashboard()
}

const handleConfirmAgencySelection = async () => {
  if (!selectedAgencyChoice.value) return
  loginError.value = ''
  isLoggingIn.value = true
  try {
    const sel = await directBrowserKanbinouSelectAgency({
      baseUrl: pendingKanbinouBaseUrl.value,
      selectionToken: pendingSelectionToken.value,
      agencyId: selectedAgencyChoice.value
    })
    await finishBrowserKanbinouSession(pendingKanbinouBaseUrl.value, sel.token, sel.user)
  } catch (err) {
    loginError.value = err.message
  } finally {
    isLoggingIn.value = false
  }
}

const handleKanbinouInvitePasteLogin = async () => {
  if (!loginForm.value.kanbinouInviteLink.trim()) return
  loginError.value = ''
  isLoggingIn.value = true
  try {
    await authStore.enrollFromInput(loginForm.value.kanbinouInviteLink.trim())
    if (!authStore.isAdmin) {
      loginError.value = "Ce lien Kanbinou appartient à un collaborateur (non Admin). Votre appareil est bien relié en tant qu'opérateur, mais utilisez le QR/lien d'un Administrateur Kanbinou pour ouvrir l'administration."
      return
    }
    await loadAdminDashboard()
    showAutoImportBannerIfPresent()
  } catch (err) {
    loginError.value = err.message
  } finally {
    isLoggingIn.value = false
  }
}

const handleAdminLogin = async () => {
  loginError.value = ''
  isLoggingIn.value = true
  try {
    if (loginTab.value === 'kanbinou') {
      // 1. Priorité : Connexion directe Navigateur -> Kanbinou (évite tout blocage WAF/TigerProtect entre serveurs !)
      try {
        const { baseUrl, data } = await directBrowserKanbinouLogin({
          kanbinouUrl: loginForm.value.kanbinouUrl,
          username: loginForm.value.username,
          password: loginForm.value.password,
          agencyId: loginForm.value.agencyId
        })

        // Si le compte gère plusieurs agences sur Kanbinou Cloud -> afficher le sélecteur d'agence
        if (data.requiresAgencySelection && Array.isArray(data.agencies) && data.agencies.length > 0) {
          const adminAgencies = data.agencies.filter(a => a.role === 'admin')
          const list = adminAgencies.length > 0 ? adminAgencies : data.agencies
          if (list.length === 1) {
            const sel = await directBrowserKanbinouSelectAgency({
              baseUrl,
              selectionToken: data.selectionToken,
              agencyId: list[0].id
            })
            await finishBrowserKanbinouSession(baseUrl, sel.token, sel.user)
            return
          }
          pendingKanbinouBaseUrl.value = baseUrl
          pendingSelectionToken.value = data.selectionToken
          pendingAgencies.value = list
          selectedAgencyChoice.value = list[0].id
          return
        }

        if (data.token && data.user) {
          await finishBrowserKanbinouSession(baseUrl, data.token, data.user)
          return
        }
      } catch (browserErr) {
        // Si c'est une erreur d'identifiants explicite de Kanbinou, on l'affiche directement
        const msg = browserErr.message || ''
        const isCorsOrNetwork = msg.includes('Failed to fetch') || msg.includes('NetworkError') || msg.includes('Load failed') || msg.includes('contacter directement')
        if (!isCorsOrNetwork) {
          throw browserErr
        }
        // Sinon (CORS strict personnalisé), bascule automatique via le serveur Backend !
        await authStore.loginAdmin({
          mode: 'kanbinou',
          kanbinouUrl: loginForm.value.kanbinouUrl,
          username: loginForm.value.username,
          password: loginForm.value.password,
          agencyId: loginForm.value.agencyId
        })
      }
    } else {
      await authStore.loginAdmin({
        mode: 'local',
        password: loginForm.value.localPassword
      })
    }
    await loadAdminDashboard()
    showAutoImportBannerIfPresent()
  } catch (err) {
    loginError.value = err.message
  } finally {
    isLoggingIn.value = false
  }
}

const loadAdminDashboard = async () => {
  if (!authStore.isAdmin) return
  isLoadingData.value = true
  try {
    const [usersData, devicesData] = await Promise.all([
      fetchAdminUsers(),
      fetchDevices('', true)
    ])
    users.value = usersData.users || []
    allDevices.value = devicesData.devices || []
  } catch (err) {
    showBanner(err.message, 'error')
  } finally {
    isLoadingData.value = false
  }
}

const openCreateUser = () => {
  editingUserId.value = null
  deviceFilterText.value = ''
  userForm.value = {
    name: '',
    role: 'operator',
    seeAll: false,
    categories: ['Location'],
    assignedSerials: []
  }
  showUserEditor.value = true
}

const openEditUser = (u) => {
  editingUserId.value = u.id
  deviceFilterText.value = ''
  const ownedSerials = allDevices.value
    .filter(d => Number(d.assigned_user_id) === Number(u.id))
    .map(d => d.serial_number)

  userForm.value = {
    name: u.name,
    role: u.role || 'operator',
    seeAll: Boolean(u.scopes?.seeAll),
    categories: [...(u.scopes?.categories || [])],
    assignedSerials: ownedSerials
  }
  showUserEditor.value = true
}

const toggleCategoryScope = (catId) => {
  const idx = userForm.value.categories.indexOf(catId)
  if (idx >= 0) userForm.value.categories.splice(idx, 1)
  else userForm.value.categories.push(catId)
}

const toggleAssignedSerial = (serial) => {
  const idx = userForm.value.assignedSerials.indexOf(serial)
  if (idx >= 0) userForm.value.assignedSerials.splice(idx, 1)
  else userForm.value.assignedSerials.push(serial)
}

const filteredAssignableDevices = computed(() => {
  const q = deviceFilterText.value.trim().toLowerCase()
  if (!q) return allDevices.value
  return allDevices.value.filter(d =>
    (d.serial_number || '').toLowerCase().includes(q) ||
    (d.brand || '').toLowerCase().includes(q) ||
    (d.model || '').toLowerCase().includes(q) ||
    (d.category || '').toLowerCase().includes(q)
  )
})

const saveUser = async () => {
  if (!userForm.value.name.trim()) return
  const payload = {
    name: userForm.value.name.trim(),
    role: userForm.value.role,
    scopes: {
      seeAll: userForm.value.seeAll,
      categories: userForm.value.categories,
      serials: userForm.value.assignedSerials
    },
    assignedSerials: userForm.value.assignedSerials
  }

  try {
    let savedUser
    if (editingUserId.value) {
      savedUser = await updateAdminUser(editingUserId.value, payload)
      showBanner(`✅ Périmètre mis à jour pour ${savedUser.name} (actif immédiatement sur son téléphone).`)
    } else {
      savedUser = await createAdminUser(payload)
      showBanner(`✅ Accès créé pour ${savedUser.name} ! Montrez-lui son QR Code.`)
    }
    showUserEditor.value = false
    await loadAdminDashboard()
    if (!editingUserId.value && savedUser) {
      await showQrForUser(savedUser)
    }
  } catch (err) {
    showBanner(err.message, 'error')
  }
}

const showQrForUser = async (u) => {
  qrModalUser.value = u
  const baseUrl = window.location.origin + window.location.pathname
  const url = new URL(baseUrl)
  url.searchParams.set('enroll', u.deviceToken)

  // N'ajoute &api=... QUE si cette instance utilise une API différente de l'API par défaut :
  // Garde le QR Code 2x plus aéré et ultra-facile à lire par n'importe quelle caméra !
  const currentApi = getApiBase()
  const defApi = DEFAULT_API_BASE.replace(/\/+$/, '')
  if (currentApi && currentApi !== defApi && !currentApi.includes('localhost')) {
    url.searchParams.set('api', currentApi)
  }

  qrEnrollLink.value = url.toString()
  qrDataUrl.value = await QRCode.toDataURL(qrEnrollLink.value, {
    width: 300,
    margin: 3,
    errorCorrectionLevel: 'L',
    color: { dark: '#000000', light: '#ffffff' }
  })
}

const copyEnrollLink = async () => {
  try {
    await navigator.clipboard.writeText(qrEnrollLink.value)
    showBanner("📋 Lien d'accès copié dans le presse-papiers !")
  } catch {}
}

const handleRevoke = async (u) => {
  if (!confirm(`Révoquer immédiatement l'accès de ${u.name} ? Son téléphone ne pourra plus accéder au parc ni recevoir d'alertes.`)) {
    return
  }
  try {
    await revokeAdminUser(u.id, true)
    showBanner(`🚫 Accès de ${u.name} révoqué.`)
    await loadAdminDashboard()
  } catch (err) {
    showBanner(err.message, 'error')
  }
}

const handleReactivateNewQr = async (u) => {
  try {
    const refreshed = await revokeAdminUser(u.id, false)
    await loadAdminDashboard()
    await showQrForUser(refreshed)
    showBanner(`♻️ Nouveau QR Code généré pour ${u.name}.`)
  } catch (err) {
    showBanner(err.message, 'error')
  }
}

const getBrowserKanbinouCreds = () => {
  const url = authStore.browserKanbinouAuth?.url || authStore.adminSession?.kanbinouUrl || ''
  const jwt = authStore.browserKanbinouAuth?.jwt || ''
  return { url: url.replace(/\/+$/, ''), jwt }
}

const handleImportKanbinouTeam = async () => {
  try {
    // Si le navigateur détient le jeton Kanbinou, lecture directe depuis le navigateur (contourne tout WAF serveur)
    const { url, jwt } = getBrowserKanbinouCreds()
    if (url && jwt) {
      try {
        const kRes = await fetch(`${url}/api/admin/users`, {
          headers: { Authorization: `Bearer ${jwt}` }
        })
        if (kRes.ok) {
          const kUsers = await kRes.json()
          if (Array.isArray(kUsers)) {
            const res = await importKanbinouTeamRequest(kUsers)
            showBanner(res.message || 'Équipe Kanbinou importée !')
            await loadAdminDashboard()
            return
          }
        }
      } catch {}
    }

    const res = await importKanbinouTeamRequest()
    showBanner(res.message || 'Équipe Kanbinou importée !')
    await loadAdminDashboard()
  } catch (err) {
    showBanner(err.message, 'error')
  }
}

const handleSyncToKanbinou = async () => {
  try {
    const { url, jwt } = getBrowserKanbinouCreds()
    if (url && jwt) {
      try {
        const payload = await fetchKanbinouResourcesPayload()
        if (payload.length === 0) {
          showBanner('Aucun appareil en base à synchroniser pour le moment.', 'error')
          return
        }
        const kRes = await fetch(`${url}/api/resources`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${jwt}`
          },
          body: JSON.stringify(payload)
        })
        if (kRes.ok) {
          showBanner(`✅ ${payload.length} équipement(s) synchronisé(s) vers le module Ressources de Kanbinou !`)
          return
        }
      } catch {}
    }

    const res = await syncKanbinouResourcesRequest()
    showBanner(res.message || 'Parc synchronisé vers Kanbinou !')
  } catch (err) {
    showBanner(err.message, 'error')
  }
}

const handleImportExternalCatalog = async () => {
  if (isImportingProducts.value) return
  isImportingProducts.value = true
  try {
    const { url, jwt } = getBrowserKanbinouCreds()
    if (url && jwt) {
      try {
        const kRes = await fetch(`${url}/api/resources`, {
          headers: { Authorization: `Bearer ${jwt}` }
        })
        if (kRes.ok) {
          const kResources = await kRes.json()
          if (Array.isArray(kResources)) {
            const res = await importExternalCatalogRequest(kResources)
            await localforage.removeItem('devices_list_cache_v2').catch(() => {})
            showBanner(res.message || 'Produits importés depuis Kanbinou !')
            await loadAdminDashboard()
            return
          }
        }
      } catch {}
    }

    const res = await importExternalCatalogRequest()
    await localforage.removeItem('devices_list_cache_v2').catch(() => {})
    showBanner(res.message || 'Produits importés depuis le catalogue !')
    await loadAdminDashboard()
  } catch (err) {
    showBanner(err.message, 'error')
  } finally {
    isImportingProducts.value = false
  }
}

const filteredAdminDevices = computed(() => {
  const q = adminDeviceSearch.value.trim().toLowerCase()
  if (!q) return allDevices.value
  return allDevices.value.filter(d =>
    (d.serial_number || '').toLowerCase().includes(q) ||
    (d.brand || '').toLowerCase().includes(q) ||
    (d.model || '').toLowerCase().includes(q) ||
    (d.category || '').toLowerCase().includes(q) ||
    (d.assigned_user_name || '').toLowerCase().includes(q)
  )
})

const countDevicesForUser = (userId) =>
  allDevices.value.filter(d => Number(d.assigned_user_id) === Number(userId)).length

onMounted(() => {
  if (authStore.defaultKanbinouUrl) {
    loginForm.value.kanbinouUrl = authStore.defaultKanbinouUrl
  }
  if (authStore.isAdmin) {
    loadAdminDashboard()
  }
})
</script>

<template>
  <div class="admin-container">
    <div v-if="feedback.text" class="feedback-box" :class="feedback.type">
      {{ feedback.text }}
    </div>

    <!-- ============================================================== -->
    <!-- ÉCRAN 1 : CONNEXION ADMIN (1 SEULE FOIS -> SESSION PERMANENTE) -->
    <!-- ============================================================== -->
    <div v-if="!authStore.isAdmin" class="card login-card">
      <h2>⚙️ Administration de l'organisation</h2>
      <p class="muted-text">
        Connectez-vous une seule fois : votre session restera enregistrée sur cet appareil.
      </p>

      <div class="login-tabs">
        <button
          type="button"
          :class="{ selected: loginTab === 'kanbinou' }"
          @click="loginTab = 'kanbinou'; pendingAgencies = []"
        >
          📌 Avec mon compte Kanbinou
        </button>
        <button
          type="button"
          :class="{ selected: loginTab === 'local' }"
          @click="loginTab = 'local'; pendingAgencies = []"
        >
          🔑 Mot de passe Admin local
        </button>
      </div>

      <!-- Sélecteur d'agence si le compte Kanbinou possède plusieurs espaces -->
      <div v-if="loginTab === 'kanbinou' && pendingAgencies.length > 0" class="login-form">
        <div class="form-group">
          <label>Choisissez l'espace entreprise Kanbinou à relier :</label>
          <select v-model="selectedAgencyChoice">
            <option v-for="ag in pendingAgencies" :key="ag.id" :value="ag.id">
              {{ ag.name }} ({{ ag.slug || ag.id }})
            </option>
          </select>
        </div>
        <div style="display: flex; gap: 0.5rem;">
          <button type="button" class="action-btn primary" :disabled="isLoggingIn" style="flex: 1;" @click="handleConfirmAgencySelection">
            {{ isLoggingIn ? 'Validation...' : 'Valider cet espace' }}
          </button>
          <button type="button" class="action-btn" @click="pendingAgencies = []">
            Retour
          </button>
        </div>
      </div>

      <div v-else-if="loginTab === 'kanbinou'">
        <!-- MÉTHODE EXPRESS RECOMMANDÉE : Coller le lien d'appairage Kanbinou (0 mot de passe, 0 CORS !) -->
        <div class="fast-pair-box">
          <strong>⚡ Connexion instantanée en 1 clic depuis Kanbinou (Recommandé)</strong>
          <p class="muted-text" style="margin: 0.3rem 0 0.6rem;">
            Dans Kanbinou, ouvrez <strong>Synchronisation / Compte → Afficher le QR Code → 📋 Copier</strong>, puis collez le lien ici :
          </p>
          <div style="display: flex; gap: 0.5rem;">
            <input
              type="text"
              v-model="loginForm.kanbinouInviteLink"
              placeholder="Collez ici le lien https://.../#kbn_invite=..."
              @keyup.enter="handleKanbinouInvitePasteLogin"
              style="flex: 1;"
            />
            <button
              type="button"
              class="action-btn primary"
              :disabled="isLoggingIn || !loginForm.kanbinouInviteLink.trim()"
              @click="handleKanbinouInvitePasteLogin"
            >
              {{ isLoggingIn ? '...' : 'Relier' }}
            </button>
          </div>
        </div>

        <div class="divider-or"><span>ou avec vos identifiants Kanbinou</span></div>

        <form @submit.prevent="handleAdminLogin" class="login-form">
          <div class="form-group">
            <label>Adresse de votre application Kanbinou :</label>
            <input
              type="text"
              v-model="loginForm.kanbinouUrl"
              placeholder="Ex : https://app.kanbinou.fr"
              required
            />
          </div>
          <div class="form-group">
            <label>Identifiant ou E-mail Admin Kanbinou :</label>
            <input type="text" v-model="loginForm.username" placeholder="E-mail du compte ou identifiant admin" required />
          </div>
          <div class="form-group">
            <label>Mot de passe Kanbinou :</label>
            <input type="password" v-model="loginForm.password" required class="pwd-input" />
          </div>
          <div class="form-group">
            <label>Slug / Code Agence (uniquement si identifiant local hors e-mail sur Cloud multi-agences) :</label>
            <input type="text" v-model="loginForm.agencyId" placeholder="Laisser vide si vous utilisez votre e-mail" />
          </div>
          <button type="submit" class="action-btn" :disabled="isLoggingIn" style="width: 100%;">
            {{ isLoggingIn ? 'Connexion à Kanbinou...' : 'Se connecter par identifiant' }}
          </button>
        </form>
      </div>

      <form v-else @submit.prevent="handleAdminLogin" class="login-form">
        <div class="form-group">
          <label>Mot de passe Administrateur :</label>
          <input
            type="password"
            v-model="loginForm.localPassword"
            placeholder="Défini dans ADMIN_PASSWORD côté serveur"
            required
            class="pwd-input"
          />
        </div>
        <button type="submit" class="action-btn primary" :disabled="isLoggingIn" style="width: 100%;">
          {{ isLoggingIn ? 'Vérification...' : "Déverrouiller l'administration" }}
        </button>
      </form>

      <p v-if="loginError" class="err-text">{{ loginError }}</p>
    </div>

    <!-- ============================================================== -->
    <!-- ÉCRAN 2 : GESTION DE L'ÉQUIPE, SCOPES & PONT KANBINOU          -->
    <!-- ============================================================== -->
    <div v-else>
      <div class="card admin-top-bar">
        <div>
          <strong>👤 Admin : {{ authStore.adminSession.adminName }}</strong>
          <span class="source-pill">
            {{ authStore.adminSession.authSource === 'kanbinou' ? '🔗 Lié à Kanbinou' : '🔑 Compte Local' }}
          </span>
        </div>
        <div class="top-actions">
          <button type="button" class="action-btn primary" @click="openCreateUser">
            ➕ Nouvel accès collaborateur
          </button>
          <button
            v-if="authStore.adminSession.authSource === 'kanbinou' || authStore.kanbinouConfiguredOnServer"
            type="button"
            class="action-btn"
            @click="handleImportKanbinouTeam"
            title="Créer automatiquement les profils pour les membres de votre agence Kanbinou"
          >
            📥 Importer équipe Kanbinou
          </button>
          <button
            type="button"
            class="action-btn"
            :disabled="isImportingProducts"
            @click="handleImportExternalCatalog"
            title="Lire la base produits depuis votre logiciel métier ou le module Parc de Kanbinou"
          >
            {{ isImportingProducts ? '⏳ Lecture Kanbinou...' : '📥 Lire produits (Logiciel / Kanbinou)' }}
          </button>
          <button
            v-if="authStore.adminSession.authSource === 'kanbinou' || authStore.kanbinouConfiguredOnServer"
            type="button"
            class="action-btn"
            @click="handleSyncToKanbinou"
            title="Envoyer les produits (Démo/Parc) dans le module Ressources de Kanbinou"
          >
            🔄 Synchro Parc → Kanbinou
          </button>
          <button type="button" class="btn-logout" @click="authStore.logoutAdmin">
            Déconnexion Admin
          </button>
        </div>
      </div>

      <!-- Éditeur de Collaborateur & Scopes -->
      <div v-if="showUserEditor" class="card editor-card">
        <h3>{{ editingUserId ? '✏️ Modifier le périmètre (Scope)' : '➕ Créer un accès collaborateur' }}</h3>

        <div class="form-row">
          <div class="form-group" style="flex: 2;">
            <label>Nom / Prénom du collaborateur :</label>
            <input type="text" v-model="userForm.name" placeholder="Ex : Julien (Commercial Nord)" required />
          </div>
          <div class="form-group" style="flex: 1;">
            <label>Rôle :</label>
            <select v-model="userForm.role">
              <option value="operator">Opérateur / Commercial (Scope ciblé)</option>
              <option value="manager">Responsable (Voit tout + Escalades)</option>
            </select>
          </div>
        </div>

        <div v-if="userForm.role !== 'manager'" class="scopes-box">
          <label style="margin-bottom: 0.5rem;">1. Catégories communes visibles (appareils non attribués nominativement) :</label>
          <div class="pills-wrap">
            <button
              type="button"
              :class="{ selected: userForm.seeAll }"
              @click="userForm.seeAll = !userForm.seeAll"
            >
              🌐 Voir tout le parc
            </button>
            <button
              v-for="cat in configStore.categories"
              :key="cat.id"
              type="button"
              :disabled="userForm.seeAll"
              :class="{ selected: !userForm.seeAll && userForm.categories.includes(cat.id) }"
              @click="toggleCategoryScope(cat.id)"
            >
              {{ cat.icon }} {{ cat.id }}
            </button>
          </div>

          <label style="margin-top: 1rem; margin-bottom: 0.4rem;">
            2. Produits attribués nominativement à {{ userForm.name || 'cet utilisateur' }}
            (recevra les alertes de maintien de charge pour ces produits) :
          </label>
          <input
            type="text"
            v-model="deviceFilterText"
            placeholder="Filtrer les appareils (N° série, marque, Démo...)"
            style="margin-bottom: 0.5rem;"
          />
          <div class="devices-checklist">
            <div v-if="allDevices.length === 0" class="muted-text" style="padding: 0.5rem;">
              Aucun appareil encore enregistré en base. Vous pourrez en affecter à tout moment.
            </div>
            <label
              v-for="dev in filteredAssignableDevices"
              :key="dev.serial_number"
              class="device-check-row"
            >
              <input
                type="checkbox"
                :checked="userForm.assignedSerials.includes(dev.serial_number)"
                @change="toggleAssignedSerial(dev.serial_number)"
              />
              <span>
                <strong>{{ dev.serial_number }}</strong> — {{ dev.brand }} {{ dev.model || dev.type }}
                <em class="cat-tag">({{ dev.category }})</em>
                <em v-if="dev.assigned_user_name && Number(dev.assigned_user_id) !== Number(editingUserId)" class="other-owner">
                  [Actuellement : {{ dev.assigned_user_name }}]
                </em>
              </span>
            </label>
          </div>
        </div>

        <div style="display: flex; gap: 0.5rem; margin-top: 1rem;">
          <button type="button" class="action-btn primary" @click="saveUser">
            💾 Enregistrer
          </button>
          <button type="button" class="action-btn" @click="showUserEditor = false">
            Annuler
          </button>
        </div>
      </div>

      <!-- Liste des Collaborateurs -->
      <div class="card">
        <h3 style="margin-bottom: 0.75rem;">👥 Accès Équipe & Badges QR ({{ users.length }})</h3>
        <p class="muted-text" style="margin-bottom: 1rem;">
          Montrez le QR Code à votre collaborateur une seule fois : son téléphone sera relié à votre organisation sans mot de passe.
        </p>

        <div v-if="isLoadingData" class="muted-text">Chargement...</div>
        <div v-else-if="users.length === 0" class="muted-text">
          Aucun collaborateur configuré. Cliquez sur « ➕ Nouvel accès collaborateur » pour générer un premier QR Code.
        </div>

        <div v-else class="users-list">
          <div
            v-for="u in users"
            :key="u.id"
            class="user-row"
            :class="{ revoked: !u.active }"
          >
            <div class="user-meta">
              <div class="user-title-line">
                <strong>{{ u.name }}</strong>
                <span class="role-badge">{{ u.role === 'manager' ? 'Responsable' : 'Équipe' }}</span>
                <span v-if="!u.active" class="revoked-badge">🚫 Accès révoqué</span>
                <span v-else class="code-badge">Code : {{ u.enrollCode }}</span>
              </div>
              <div class="user-scopes-line">
                <span v-if="u.role === 'manager' || u.scopes?.seeAll">🌐 Accès complet au parc</span>
                <span v-else>
                  Catégories : <strong>{{ (u.scopes?.categories || []).join(', ') || 'Aucune' }}</strong>
                  • Produits attitrés : <strong>{{ countDevicesForUser(u.id) }} appareil(s)</strong>
                </span>
              </div>
            </div>

            <div class="user-actions">
              <button v-if="u.active" type="button" class="action-btn primary btn-compact" @click="showQrForUser(u)">
                📱 QR Code
              </button>
              <button v-if="u.active" type="button" class="btn-compact" @click="openEditUser(u)">
                ✏️ Scopes
              </button>
              <button v-if="u.active" type="button" class="btn-compact danger-btn" @click="handleRevoke(u)">
                🚫 Révoquer
              </button>
              <button v-else type="button" class="btn-compact" @click="handleReactivateNewQr(u)">
                ♻️ Réactiver (Nouveau QR)
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Aperçu direct des Produits importés / suivis dans le Parc -->
      <div class="card">
        <div class="devices-preview-header">
          <div>
            <h3 style="margin: 0 0 0.25rem;">📦 Parc Matériel suivi ({{ allDevices.length }} produit{{ allDevices.length > 1 ? 's' : '' }})</h3>
            <p class="muted-text" style="margin: 0;">
              Produits synchronisés depuis le module <strong>🦼 Parc : Produits</strong> de Kanbinou ou ajoutés via le scanner.
            </p>
          </div>
          <button
            type="button"
            class="action-btn btn-compact"
            :disabled="isImportingProducts"
            @click="handleImportExternalCatalog"
          >
            {{ isImportingProducts ? '⏳ Synchronisation...' : '📥 Importer / Actualiser depuis Kanbinou' }}
          </button>
        </div>

        <input
          v-if="allDevices.length > 4"
          type="text"
          v-model="adminDeviceSearch"
          placeholder="Rechercher un produit (N° série, nom, catégorie, responsable...)"
          style="margin: 0.75rem 0 0.5rem;"
        />

        <div v-if="isLoadingData" class="muted-text" style="margin-top: 0.75rem;">Chargement du parc...</div>
        <div v-else-if="allDevices.length === 0" class="empty-catalog-hint">
          Aucun produit dans le parc pour l'instant. Ajoutez vos équipements dans le bouton <strong>🦼 Parc</strong> de Kanbinou puis cliquez sur <strong>« 📥 Importer / Actualiser depuis Kanbinou »</strong> (ou scannez un produit dans l'onglet <em>Maintien de charge</em>).
        </div>
        <div v-else class="admin-devices-list">
          <div
            v-for="dev in filteredAdminDevices"
            :key="dev.serial_number"
            class="admin-device-item"
          >
            <div>
              <strong>{{ dev.brand ? `${dev.brand} ` : '' }}{{ dev.model || dev.type }}</strong>
              <span class="code-badge" style="margin-left: 0.4rem;">{{ dev.serial_number }}</span>
              <span class="role-badge" style="margin-left: 0.35rem;">{{ dev.category }}</span>
            </div>
            <div class="muted-text" style="font-size: 0.78rem;">
              <span v-if="dev.assigned_user_name">👤 {{ dev.assigned_user_name }}</span>
              <span v-else>Équipe ({{ dev.category }})</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- ============================================================== -->
    <!-- MODALE D'AFFICHAGE DU QR CODE COLLABORATEUR                    -->
    <!-- ============================================================== -->
    <div v-if="qrModalUser" class="qr-backdrop" @click.self="qrModalUser = null">
      <div class="card qr-modal">
        <h3>📱 Accès de {{ qrModalUser.name }}</h3>
        <p class="muted-text">
          Scannez ce QR Code avec l'appareil photo du smartphone ou via le bouton « 📱 QR Équipe » :
        </p>
        <img v-if="qrDataUrl" :src="qrDataUrl" alt="QR Code d'enrôlement" class="qr-img" />
        <div class="short-code-box">
          <span>Ou code court manuel :</span>
          <strong>{{ qrModalUser.enrollCode }}</strong>
        </div>
        <div class="qr-modal-actions">
          <button type="button" class="action-btn primary" @click="copyEnrollLink">
            📋 Copier le lien direct
          </button>
          <button type="button" class="action-btn" @click="qrModalUser = null">
            Fermer
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.admin-container { display: flex; flex-direction: column; gap: 1rem; }
.muted-text { font-size: 0.875rem; color: var(--text-muted); }
.err-text { color: var(--danger); font-size: 0.875rem; margin-top: 0.75rem; font-weight: 500; }
.feedback-box {
  padding: 0.75rem 1rem;
  border-radius: var(--radius-md);
  font-weight: 500;
  font-size: 0.9rem;
}
.feedback-box.success { background: #dcfce7; color: #166534; border: 1px solid #86efac; }
.feedback-box.error { background: #fee2e2; color: #991b1b; border: 1px solid #fca5a5; }

.login-tabs { display: flex; gap: 0.5rem; margin: 1rem 0; }
.login-tabs button { flex: 1; }
.fast-pair-box {
  background: #f0f9ff;
  border: 1px solid #bae6fd;
  border-radius: var(--radius-md);
  padding: 0.9rem;
  margin-bottom: 1rem;
}
.divider-or {
  text-align: center;
  margin: 0.85rem 0;
  color: var(--text-muted);
  font-size: 0.8rem;
  position: relative;
}
.pwd-input {
  width: 100%;
  padding: 0.5rem;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  font-size: 1rem;
}

.admin-top-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.75rem;
  margin-bottom: 0;
}
.source-pill {
  margin-left: 0.5rem;
  font-size: 0.75rem;
  padding: 0.15rem 0.5rem;
  border-radius: 999px;
  background: #e0f2fe;
  color: #0369a1;
  font-weight: 600;
}
.top-actions { display: flex; flex-wrap: wrap; gap: 0.45rem; align-items: center; }
.btn-logout { font-size: 0.78rem; padding: 0.4rem 0.65rem; color: var(--danger); border-color: #fecaca; }

.form-row { display: flex; gap: 0.75rem; flex-wrap: wrap; }
.pills-wrap { display: flex; gap: 0.4rem; flex-wrap: wrap; }
.devices-checklist {
  max-height: 210px;
  overflow-y: auto;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  padding: 0.5rem;
  background: var(--bg-color);
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}
.device-check-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.85rem;
  cursor: pointer;
  margin: 0;
}
.cat-tag { color: var(--text-muted); font-style: normal; font-size: 0.78rem; margin-left: 0.25rem; }
.other-owner { color: #b45309; font-style: normal; font-size: 0.75rem; margin-left: 0.25rem; }

.users-list { display: flex; flex-direction: column; gap: 0.65rem; }
.user-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.75rem;
  padding: 0.85rem;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-color);
}
.user-row.revoked { opacity: 0.6; }
.user-title-line { display: flex; align-items: center; gap: 0.45rem; flex-wrap: wrap; }
.role-badge, .code-badge, .revoked-badge {
  font-size: 0.72rem;
  padding: 0.1rem 0.45rem;
  border-radius: 4px;
  font-weight: 600;
}
.role-badge { background: #e2e8f0; color: #334155; }
.code-badge { background: #dbeafe; color: #1e40af; font-family: monospace; }
.revoked-badge { background: #fee2e2; color: #991b1b; }
.user-scopes-line { font-size: 0.8rem; color: var(--text-muted); margin-top: 0.2rem; }
.user-actions { display: flex; gap: 0.4rem; flex-wrap: wrap; }
.btn-compact { padding: 0.35rem 0.65rem; font-size: 0.8rem; }
.danger-btn { color: var(--danger); border-color: #fecaca; }

.devices-preview-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 0.75rem;
  flex-wrap: wrap;
}
.empty-catalog-hint {
  margin-top: 0.85rem;
  padding: 0.85rem;
  background: var(--bg-color);
  border: 1px dashed var(--border-color);
  border-radius: var(--radius-md);
  font-size: 0.85rem;
  color: var(--text-muted);
}
.admin-devices-list {
  margin-top: 0.75rem;
  max-height: 280px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}
.admin-device-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-color);
  font-size: 0.86rem;
}

.qr-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.65);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem;
  z-index: 110;
}
.qr-modal { max-width: 380px; width: 100%; text-align: center; margin-bottom: 0; }
.qr-img { width: 270px; height: 270px; margin: 0.75rem auto; display: block; border-radius: 8px; border: 1px solid var(--border-color); background: #fff; }
.short-code-box {
  background: var(--bg-color);
  padding: 0.6rem;
  border-radius: var(--radius-md);
  margin-bottom: 1rem;
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}
.short-code-box strong { font-size: 1.25rem; letter-spacing: 0.08em; color: var(--primary-color); }
.qr-modal-actions { display: flex; gap: 0.5rem; justify-content: center; }
</style>
