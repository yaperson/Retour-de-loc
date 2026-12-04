import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import localforage from 'localforage'
import {
  enrollDeviceAccess,
  fetchCurrentUserSession,
  adminLoginRequest,
  fetchAdminSession,
  adminLogoutRequest
} from '../utils/api'
import { syncPushSubscriptionIfGranted } from '../utils/pushService'

const IDB_USER_KEY = 'enrolled_user_backup_v1'
const IDB_ADMIN_KEY = 'admin_session_backup_v1'

export const useAuthStore = defineStore('auth', () => {
  // Utilisateur terrain (enrôlé par QR Code / Code permanent — ZÉRO mot de passe, ZÉRO expiration)
  const currentUser = ref(null)
  const hasTeamConfigured = ref(false)

  // Session Administrateur (persistante également pour éviter les reconnexions répétées)
  const adminSession = ref(null)
  const defaultKanbinouUrl = ref('')
  const kanbinouConfiguredOnServer = ref(false)

  const isEnrolled = computed(() => Boolean(currentUser.value?.id))
  const isAdmin = computed(() => Boolean(adminSession.value?.adminName))
  const operatorDisplayName = computed(() =>
    currentUser.value?.name || adminSession.value?.adminName || 'Opérateur'
  )

  async function persistUserLocally(userObj, token) {
    currentUser.value = userObj
    if (token) {
      localStorage.setItem('device_access_token', token)
    }
    await localforage.setItem(IDB_USER_KEY, {
      token: token || localStorage.getItem('device_access_token'),
      user: JSON.parse(JSON.stringify(userObj))
    })
  }

  async function clearUserLocally() {
    currentUser.value = null
    localStorage.removeItem('device_access_token')
    await localforage.removeItem(IDB_USER_KEY)
  }

  async function persistAdminLocally(sessionObj, token) {
    adminSession.value = sessionObj
    if (token) {
      localStorage.setItem('admin_session_token', token)
    }
    await localforage.setItem(IDB_ADMIN_KEY, {
      token: token || localStorage.getItem('admin_session_token'),
      session: JSON.parse(JSON.stringify(sessionObj))
    })
  }

  /**
   * Auto-restauration silencieuse au lancement + détection d'un QR Code d'enrôlement dans l'URL (?enroll=...)
   */
  async function initAuth() {
    // 1. Restauration croisée localStorage <-> IndexedDB (anti-déconnexion navigateur mobile)
    try {
      const backupUser = await localforage.getItem(IDB_USER_KEY)
      if (backupUser?.token && !localStorage.getItem('device_access_token')) {
        localStorage.setItem('device_access_token', backupUser.token)
      }
      if (backupUser?.user) {
        currentUser.value = backupUser.user
      }

      const backupAdmin = await localforage.getItem(IDB_ADMIN_KEY)
      if (backupAdmin?.token && !localStorage.getItem('admin_session_token')) {
        localStorage.setItem('admin_session_token', backupAdmin.token)
      }
      if (backupAdmin?.session) {
        adminSession.value = backupAdmin.session
      }
    } catch {}

    // 2. Vérifier si l'URL contient un lien magique QR Code (?enroll=... et optionnellement &api=...)
    const params = new URLSearchParams(window.location.search)
    const enrollParam = params.get('enroll')
    const customApi = params.get('api')

    if (enrollParam) {
      try {
        await enrollFromInput(enrollParam, customApi)
        // Nettoyer l'URL sans recharger la page
        params.delete('enroll')
        params.delete('api')
        const cleanSearch = params.toString()
        window.history.replaceState({}, '', window.location.pathname + (cleanSearch ? `?${cleanSearch}` : ''))
      } catch (err) {
        console.warn('Échec auto-enrôlement URL :', err.message)
      }
    }

    // 3. Synchronisation avec le serveur en arrière-plan (met à jour les scopes si l'admin les a changés !)
    try {
      const me = await fetchCurrentUserSession()
      if (me) {
        hasTeamConfigured.value = Boolean(me.hasTeamConfigured)
        kanbinouConfiguredOnServer.value = Boolean(me.kanbinouConfigured)
        defaultKanbinouUrl.value = me.defaultKanbinouUrl || ''
        if (me.user) {
          await persistUserLocally(me.user, localStorage.getItem('device_access_token'))
        } else if (me.revoked) {
          // Révocation explicite décidée par l'administrateur
          await clearUserLocally()
        }
      }
    } catch {
      // Hors-ligne : on conserve impérativement la session locale sans JAMAIS déconnecter le technicien !
    }

    // 4. Vérification session Admin si un token Admin est présent
    if (localStorage.getItem('admin_session_token')) {
      try {
        const adm = await fetchAdminSession()
        if (adm?.session) {
          await persistAdminLocally(adm.session, localStorage.getItem('admin_session_token'))
        } else if (adm?.invalid) {
          adminSession.value = null
          localStorage.removeItem('admin_session_token')
          await localforage.removeItem(IDB_ADMIN_KEY)
        }
      } catch {
        // Hors-ligne : garde l'état local
      }
    }
  }

  /**
   * Accepte soit une URL complète scannée d'un QR Code, soit un JSON { api, token }, soit un code court (ACC-XXXX)
   */
  async function enrollFromInput(rawInput, explicitApi = null) {
    let tokenOrCode = String(rawInput || '').trim()
    let targetApi = explicitApi || null

    // Si l'utilisateur a scanné le QR Code depuis le scanner interne de l'app
    if (tokenOrCode.startsWith('http://') || tokenOrCode.startsWith('https://')) {
      try {
        const parsedUrl = new URL(tokenOrCode)
        const extracted = parsedUrl.searchParams.get('enroll')
        const extractedApi = parsedUrl.searchParams.get('api')
        if (extracted) tokenOrCode = extracted
        if (extractedApi) targetApi = extractedApi
      } catch {}
    } else if (tokenOrCode.startsWith('{')) {
      try {
        const parsed = JSON.parse(tokenOrCode)
        if (parsed.enroll || parsed.token) tokenOrCode = parsed.enroll || parsed.token
        if (parsed.api) targetApi = parsed.api
      } catch {}
    }

    if (targetApi) {
      localStorage.setItem('custom_api_base', targetApi)
    }

    const res = await enrollDeviceAccess(tokenOrCode, targetApi)
    await persistUserLocally(res.user, res.deviceToken)
    hasTeamConfigured.value = true

    // Rattache immédiatement l'abonnement Push de ce smartphone à cet utilisateur !
    await syncPushSubscriptionIfGranted()

    if (targetApi && targetApi !== window.location.origin) {
      // Recharge proprement si l'entreprise pointe vers un serveur dédié différent
      window.location.reload()
    }

    return res.user
  }

  async function loginAdmin(credentials) {
    const res = await adminLoginRequest(credentials)
    await persistAdminLocally(res.session, res.adminToken)
    await syncPushSubscriptionIfGranted()
    return res.session
  }

  async function logoutAdmin() {
    await adminLogoutRequest()
    adminSession.value = null
    localStorage.removeItem('admin_session_token')
    await localforage.removeItem(IDB_ADMIN_KEY)
  }

  return {
    currentUser,
    hasTeamConfigured,
    adminSession,
    defaultKanbinouUrl,
    kanbinouConfiguredOnServer,
    isEnrolled,
    isAdmin,
    operatorDisplayName,
    initAuth,
    enrollFromInput,
    loginAdmin,
    logoutAdmin,
    clearUserLocally
  }
})
