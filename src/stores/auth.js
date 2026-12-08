import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import localforage from 'localforage'
import {
  enrollDeviceAccess,
  consumeKanbinouPairingOnServer,
  fetchCurrentUserSession,
  adminLoginRequest,
  fetchAdminSession,
  adminLogoutRequest
} from '../utils/api'
import { syncPushSubscriptionIfGranted } from '../utils/pushService'

const IDB_USER_KEY = 'enrolled_user_backup_v1'
const IDB_ADMIN_KEY = 'admin_session_backup_v1'

function decodeBase64UrlUtf8(b64u) {
  let b64 = String(b64u || '').replace(/-/g, '+').replace(/_/g, '/')
  while (b64.length % 4) b64 += '='
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new TextDecoder().decode(bytes)
}

/**
 * Calcule localement l'empreinte publique 8-hex de la clé d'espace Kanbinou (KBN-...)
 * sans JAMAIS transmettre la clé E2EE KBN-... sur le réseau (respect 100 % Zéro-Connaissance !).
 */
async function computeKanbinouAgencyKeyId(rawKey) {
  const clean = String(rawKey || '').trim()
  if (!clean || !globalThis.crypto?.subtle) return ''
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`kanbinou-key-id:${clean}`)
  )
  return Array.from(new Uint8Array(digest).slice(0, 4))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('')
}

/**
 * Détecte et extrait un QR Code / Lien d'appairage natif Kanbinou (#kbn_invite=...)
 */
function parseKanbinouInviteLink(inputStr) {
  const str = String(inputStr || '').trim()
  const match = str.match(/kbn_invite=([A-Za-z0-9_-]+)/)
  if (!match) return null
  try {
    const parsed = JSON.parse(decodeBase64UrlUtf8(match[1]))
    let originUrl = typeof parsed.s === 'string' && parsed.s.trim() ? parsed.s.trim() : ''
    if (!originUrl && /^https?:\/\//i.test(str)) {
      const u = new URL(str)
      originUrl = `${u.origin}${u.pathname}`.replace(/\/index\.html$/i, '').replace(/\/+$/, '')
    }
    return {
      teamKey: typeof parsed.k === 'string' ? parsed.k.trim() : '',
      kanbinouUrl: originUrl,
      pairingToken: typeof parsed.p === 'string' ? parsed.p.trim() : '',
      username: typeof parsed.u === 'string' ? parsed.u.trim() : ''
    }
  } catch {
    return null
  }
}

export const useAuthStore = defineStore('auth', () => {
  const currentUser = ref(null)
  const hasTeamConfigured = ref(false)

  const adminSession = ref(null)
  const defaultKanbinouUrl = ref('')
  const kanbinouConfiguredOnServer = ref(false)
  const browserKanbinouAuth = ref({ url: '', jwt: '' })
  const lastAutoImport = ref(null)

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

  async function persistAdminLocally(sessionObj, token, extraKanbinou = null) {
    adminSession.value = sessionObj
    if (token) {
      localStorage.setItem('admin_session_token', token)
    }
    if (extraKanbinou?.jwt) {
      browserKanbinouAuth.value = { url: extraKanbinou.url || '', jwt: extraKanbinou.jwt }
    }
    await localforage.setItem(IDB_ADMIN_KEY, {
      token: token || localStorage.getItem('admin_session_token'),
      session: JSON.parse(JSON.stringify(sessionObj)),
      browserKanbinou: JSON.parse(JSON.stringify(browserKanbinouAuth.value))
    })
  }

  async function initAuth() {
    // 1. Restauration croisée localStorage <-> IndexedDB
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
      if (backupAdmin?.browserKanbinou?.jwt) {
        browserKanbinouAuth.value = backupAdmin.browserKanbinou
      }
    } catch {}

    // 2. Enrôlement automatique par lien QR (?enroll=...) : nettoyer l'URL EN PREMIER pour éviter toute boucle !
    const params = new URLSearchParams(window.location.search)
    const enrollParam = params.get('enroll')
    const customApi = params.get('api')

    if (enrollParam) {
      params.delete('enroll')
      params.delete('api')
      const cleanSearch = params.toString()
      window.history.replaceState({}, '', window.location.pathname + (cleanSearch ? `?${cleanSearch}` : ''))

      try {
        await enrollFromInput(enrollParam, customApi)
      } catch (err) {
        console.warn('Échec auto-enrôlement URL :', err.message)
      }
    }

    // 3. Synchronisation avec le serveur en arrière-plan
    try {
      const me = await fetchCurrentUserSession()
      if (me) {
        hasTeamConfigured.value = Boolean(me.hasTeamConfigured)
        kanbinouConfiguredOnServer.value = Boolean(me.kanbinouConfigured)
        defaultKanbinouUrl.value = me.defaultKanbinouUrl || ''
        if (me.user) {
          await persistUserLocally(me.user, localStorage.getItem('device_access_token'))
        } else if (me.revoked) {
          await clearUserLocally()
        }
      }
    } catch {}

    // 4. Vérification session Admin si présente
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
      } catch {}
    }
  }

  /**
   * Accepte une URL QR Code (?enroll=...), un JSON, un token brut ou un code court (ACC-XXXXXX / accxxxxxx)
   * Ne recharge JAMAIS brutalement la page : l'appairage est instantané.
   */
  async function enrollFromInput(rawInput, explicitApi = null) {
    let tokenOrCode = String(rawInput || '').trim()
    let targetApi = explicitApi ? String(explicitApi).trim() : null

    // Cas 0 : L'utilisateur a collé uniquement sa clé de chiffrement E2EE brute "KBN-XXXX-..."
    if (/^KBN-[A-Z0-9]{4}(-[A-Z0-9]{4}){3,}$/i.test(tokenOrCode)) {
      throw new Error(
        "Ceci est votre Clé secrète de chiffrement Kanbinou (qui ne doit jamais être envoyée sur le réseau). Dans Kanbinou (icône Synchronisation / Compte), cliquez juste au-dessus sur « Afficher le QR Code » et scannez-le (ou cliquez sur « Copier » et collez le lien ici) !"
      )
    }

    // Cas 1 : QR Code ou Lien d'appairage natif généré depuis Kanbinou (#kbn_invite=...) !
    const kbnInvite = parseKanbinouInviteLink(tokenOrCode)
    if (kbnInvite) {
      if (!kbnInvite.pairingToken) {
        throw new Error(
          "Ce lien Kanbinou est un lien de partage de clé seule (sans jeton de connexion). Dans Kanbinou, utilisez le bouton « Afficher le QR Code » de la section « Connecter un autre appareil » !"
        )
      }
      const agencyKeyId = kbnInvite.teamKey ? await computeKanbinouAgencyKeyId(kbnInvite.teamKey) : ''
      const pairRes = await consumeKanbinouPairingOnServer({
        kanbinouUrl: kbnInvite.kanbinouUrl || defaultKanbinouUrl.value,
        pairingToken: kbnInvite.pairingToken,
        agencyKeyId
      })
      await persistUserLocally(pairRes.user, pairRes.deviceToken)
      if (pairRes.adminToken && pairRes.adminSession) {
        await persistAdminLocally(pairRes.adminSession, pairRes.adminToken)
      }
      hasTeamConfigured.value = true
      kanbinouConfiguredOnServer.value = true
      lastAutoImport.value = pairRes.autoImport || null
      await localforage.removeItem('devices_list_cache_v2').catch(() => {})
      syncPushSubscriptionIfGranted().catch(() => {})
      return pairRes.user
    }

    // Cas 2 : URL complète scannée depuis le QR Code Retour de Loc (?enroll=...)
    if (/https?:\/\//i.test(tokenOrCode) || tokenOrCode.includes('enroll=')) {
      try {
        const urlMatch = tokenOrCode.match(/https?:\/\/[^\s"']+/i)
        const parsedUrl = new URL(urlMatch ? urlMatch[0] : tokenOrCode, window.location.origin)
        const extracted = parsedUrl.searchParams.get('enroll')
        const extractedApi = parsedUrl.searchParams.get('api')
        if (extracted) tokenOrCode = extracted.trim()
        if (extractedApi) targetApi = extractedApi.trim()
      } catch {
        const m = tokenOrCode.match(/[?&]enroll=([^&#\s]+)/i)
        if (m && m[1]) tokenOrCode = decodeURIComponent(m[1]).trim()
      }
    } else if (tokenOrCode.startsWith('{')) {
      try {
        const parsed = JSON.parse(tokenOrCode)
        if (parsed.enroll || parsed.token) tokenOrCode = String(parsed.enroll || parsed.token).trim()
        if (parsed.api) targetApi = String(parsed.api).trim()
      } catch {}
    }

    if (targetApi) {
      localStorage.setItem('custom_api_base', targetApi.replace(/\/+$/, ''))
    }

    const res = await enrollDeviceAccess(tokenOrCode, targetApi)
    await persistUserLocally(res.user, res.deviceToken)
    hasTeamConfigured.value = true

    syncPushSubscriptionIfGranted().catch(() => {})
    return res.user
  }

  async function loginAdmin(credentials, extraKanbinou = null) {
    const res = await adminLoginRequest(credentials)
    await persistAdminLocally(res.session, res.adminToken, extraKanbinou)
    if (res.autoImport) {
      kanbinouConfiguredOnServer.value = true
      lastAutoImport.value = res.autoImport
      await localforage.removeItem('devices_list_cache_v2').catch(() => {})
    }
    syncPushSubscriptionIfGranted().catch(() => {})
    return res.session
  }

  async function logoutAdmin() {
    await adminLogoutRequest()
    adminSession.value = null
    browserKanbinouAuth.value = { url: '', jwt: '' }
    localStorage.removeItem('admin_session_token')
    await localforage.removeItem(IDB_ADMIN_KEY)
  }

  return {
    currentUser,
    hasTeamConfigured,
    adminSession,
    defaultKanbinouUrl,
    kanbinouConfiguredOnServer,
    browserKanbinouAuth,
    lastAutoImport,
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
