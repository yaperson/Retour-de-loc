// Configuration dynamique de l'URL de base de l'API (sans jamais nécessiter de reload bloquant)
export const DEFAULT_API_BASE = import.meta.env.VITE_API_URL ||
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
    ? 'http://localhost:3000'
    : 'https://hopicile.r32-dev.fr/hopicile-tech')

export function getApiBase() {
  try {
    const custom = localStorage.getItem('custom_api_base')
    if (custom && custom.trim()) return custom.trim().replace(/\/+$/, '')
  } catch {}
  return DEFAULT_API_BASE.replace(/\/+$/, '')
}

// Conservé pour compatibilité d'import
export const API_BASE = getApiBase()

export function getAuthHeaders(extra = {}) {
  const headers = { ...extra }
  try {
    const deviceToken = localStorage.getItem('device_access_token')
    if (deviceToken) headers['X-Device-Token'] = deviceToken

    const adminToken = localStorage.getItem('admin_session_token')
    if (adminToken) headers['X-Admin-Token'] = adminToken
  } catch {}
  return headers
}

export function resolveMediaUrl(urlOrPath) {
  if (!urlOrPath) return null
  if (urlOrPath.startsWith('data:') || urlOrPath.startsWith('http://') || urlOrPath.startsWith('https://')) {
    return urlOrPath
  }
  const base = getApiBase()
  return `${base}${urlOrPath.startsWith('/') ? '' : '/'}${urlOrPath}`
}

/**
 * Nettoie intelligemment toute URL Kanbinou saisie (retire /compte, #/..., www -> app.kanbinou.fr...)
 */
export function normalizeKanbinouUrlCandidates(rawUrl) {
  let target = String(rawUrl || '').trim()
  if (!target) return []
  if (!/^https?:\/\//i.test(target)) {
    target = `https://${target}`
  }
  try {
    const u = new URL(target)
    u.hash = ''
    u.search = ''
    const cleanPath = u.pathname
      .replace(/\/(compte|login|signin|superadmin|site|demarrer|cgu|index\.html)(\/.*)?$/i, '')
      .replace(/\/+$/, '')

    const list = [`${u.origin}${cleanPath}`]
    if (cleanPath && u.origin !== list[0]) list.push(u.origin)

    if (!u.hostname.startsWith('app.') && !u.hostname.includes('localhost') && !/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)) {
      const bare = u.hostname.replace(/^www\./i, '')
      list.push(`${u.protocol}//app.${bare}`)
    }
    return [...new Set(list)]
  } catch {
    return [target.replace(/\/+$/, '')]
  }
}

// ==========================================
// 0. CONFIGURATION MÉTIER DYNAMIQUE
// ==========================================
export async function fetchBusinessConfig() {
  const res = await fetch(`${getApiBase()}/api/config`, {
    headers: getAuthHeaders()
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const data = await res.json()
  return data.config
}

// ==========================================
// 1. ENRÔLEMENT ÉQUIPE & AUTH ADMIN (+ KANBINOU DIRECT NAVIGATEUR)
// ==========================================
export async function enrollDeviceAccess(codeOrToken, customApiBase = null) {
  const targetBase = (customApiBase || getApiBase()).replace(/\/+$/, '')
  const res = await fetch(`${targetBase}/api/auth/enroll`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ codeOrToken })
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || "Code d'accès invalide ou révoqué")
  return data
}

export async function consumeKanbinouPairingOnServer({ kanbinouUrl, pairingToken, agencyKeyId }) {
  const res = await fetch(`${getApiBase()}/api/auth/kanbinou-pair`, {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ kanbinouUrl, pairingToken, agencyKeyId })
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || "Impossible de valider ce QR Code Kanbinou")
  return data
}

export async function fetchCurrentUserSession() {
  const res = await fetch(`${getApiBase()}/api/auth/me`, {
    headers: getAuthHeaders()
  })
  if (!res.ok) return null
  return await res.json()
}

/**
 * Authentification directe depuis le navigateur vers Kanbinou (évite 100 % des blocages WAF / TigerProtect serveur-à-serveur)
 * Note : n'envoie PAS d'en-tête X-Agency-Id (non listé dans CORS Kanbinou), passe agencyId dans le body JSON !
 */
export async function directBrowserKanbinouLogin({ kanbinouUrl, username, password, agencyId }) {
  const candidates = normalizeKanbinouUrlCandidates(kanbinouUrl)
  if (candidates.length === 0) {
    throw new Error("Veuillez saisir l'adresse de votre Kanbinou (ex: https://app.kanbinou.fr).")
  }

  const cleanAgency = String(agencyId || '').trim()
  let lastNetworkErr = null

  for (const baseUrl of candidates) {
    try {
      const doPost = async (ag) => {
        const body = {
          username: String(username || '').trim(),
          password: String(password || ''),
          remember: true
        }
        if (ag) body.agencyId = ag
        const res = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        })
        const ct = res.headers.get('content-type') || ''
        if (!ct.includes('application/json')) {
          return { nonJson: true, status: res.status }
        }
        const data = await res.json().catch(() => ({}))
        return { nonJson: false, ok: res.ok, status: res.status, data }
      }

      let attempt = await doPost(cleanAgency)
      if (attempt.nonJson) continue

      // Si l'utilisateur avait tapé le nom de l'entreprise au lieu du slug dans Code Agence -> retenter sans agencyId
      if (!attempt.ok && cleanAgency && attempt.status === 401) {
        const retry = await doPost('')
        if (!retry.nonJson && (retry.ok || retry.data?.error)) {
          attempt = retry
        }
      }

      if (!attempt.ok) {
        throw new Error(attempt.data?.error || `Identifiants refusés par Kanbinou (HTTP ${attempt.status})`)
      }

      return { baseUrl, data: attempt.data }
    } catch (err) {
      // Si Kanbinou a explicitement répondu une erreur métier JSON (ex: mot de passe incorrect), on la remonte tout de suite
      if (err.message && !err.message.includes('Failed to fetch') && !err.message.includes('NetworkError') && !err.message.includes('Load failed')) {
        throw err
      }
      lastNetworkErr = err
    }
  }

  throw lastNetworkErr || new Error('Impossible de contacter directement cette adresse Kanbinou.')
}

export async function directBrowserKanbinouSelectAgency({ baseUrl, selectionToken, agencyId }) {
  const res = await fetch(`${baseUrl}/api/auth/select-agency`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ selectionToken, agencyId })
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || "Impossible de sélectionner l'agence Kanbinou")
  return data
}

export async function adminLoginRequest(payload) {
  const res = await fetch(`${getApiBase()}/api/admin/login`, {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload)
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Connexion administrateur refusée')
  return data
}

export async function fetchAdminSession() {
  const res = await fetch(`${getApiBase()}/api/admin/me`, {
    headers: getAuthHeaders()
  })
  if (!res.ok) return null
  return await res.json()
}

export async function adminLogoutRequest() {
  await fetch(`${getApiBase()}/api/admin/logout`, {
    method: 'POST',
    headers: getAuthHeaders()
  }).catch(() => {})
}

export async function fetchAdminUsers() {
  const res = await fetch(`${getApiBase()}/api/admin/users`, {
    headers: getAuthHeaders()
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Accès refusé')
  return data
}

export async function createAdminUser(userData) {
  const res = await fetch(`${getApiBase()}/api/admin/users`, {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(userData)
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Erreur création utilisateur')
  return data.user
}

export async function updateAdminUser(id, userData) {
  const res = await fetch(`${getApiBase()}/api/admin/users/${id}`, {
    method: 'PUT',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(userData)
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Erreur mise à jour utilisateur')
  return data.user
}

export async function revokeAdminUser(id, revokeCompletely = true) {
  const res = await fetch(`${getApiBase()}/api/admin/users/${id}/revoke`, {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ revokeCompletely })
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Erreur révocation')
  return data.user
}

export async function importKanbinouTeamRequest(browserUsersList = null) {
  const res = await fetch(`${getApiBase()}/api/admin/kanbinou/import-users`, {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(browserUsersList ? { users: browserUsersList } : {})
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || "Impossible d'importer l'équipe Kanbinou")
  return data
}

export async function fetchKanbinouResourcesPayload() {
  const res = await fetch(`${getApiBase()}/api/admin/kanbinou/resources-payload`, {
    headers: getAuthHeaders()
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Erreur préparation parc')
  return data.payload || []
}

export async function syncKanbinouResourcesRequest() {
  const res = await fetch(`${getApiBase()}/api/admin/kanbinou/sync-devices`, {
    method: 'POST',
    headers: getAuthHeaders()
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Impossible de synchroniser avec Kanbinou')
  return data
}

export async function importExternalCatalogRequest(browserResourcesList = null) {
  const res = await fetch(`${getApiBase()}/api/admin/import-catalog`, {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(browserResourcesList ? { resources: browserResourcesList } : {})
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Impossible de lire le catalogue produits')
  return data
}

// ==========================================
// 2. GESTION DU PARC MATÉRIEL & CHARGES
// ==========================================
export async function fetchDevices(category = '', includeAllAdmin = false) {
  const params = new URLSearchParams()
  if (category) params.set('category', category)
  if (includeAllAdmin) params.set('all', '1')
  const qs = params.toString()
  const url = `${getApiBase()}/api/devices${qs ? `?${qs}` : ''}`
  const res = await fetch(url, {
    headers: getAuthHeaders()
  })
  if (!res.ok) throw new Error(`Erreur HTTP ${res.status}`)
  return await res.json()
}

export async function fetchDeviceBySerial(serialNumber) {
  const res = await fetch(`${getApiBase()}/api/devices/${encodeURIComponent(serialNumber.trim())}`, {
    headers: getAuthHeaders()
  })
  if (res.status === 404) {
    const data404 = await res.json().catch(() => ({}))
    return { notFound: true, suggestion: data404.suggestion || null }
  }
  if (!res.ok) throw new Error(`Erreur HTTP ${res.status}`)
  const data = await res.json()
  return { notFound: false, device: data.device }
}

export async function createDevice(deviceData) {
  const res = await fetch(`${getApiBase()}/api/devices`, {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(deviceData)
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Erreur lors de la création')
  return data.device
}

export async function updateDevice(serialNumber, patch) {
  const res = await fetch(`${getApiBase()}/api/devices/${encodeURIComponent(serialNumber.trim())}`, {
    method: 'PUT',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(patch)
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Erreur lors de la mise à jour')
  return data.device
}

export async function chargeDevice(serialNumber, operator = 'Opérateur', notes = '') {
  const res = await fetch(`${getApiBase()}/api/devices/${encodeURIComponent(serialNumber.trim())}/charge`, {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ operator, notes })
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Erreur lors de la charge')
  return data.device
}

// ==========================================
// 3. ARCHIVAGE & TRAÇABILITÉ RAPPORTS
// ==========================================
export async function submitReportToServer(formData) {
  const res = await fetch(`${getApiBase()}/api/reports`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: formData
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || "Erreur lors de l'enregistrement du rapport")
  return data
}

export async function fetchReportsHistory(serialNumber = '') {
  const qs = serialNumber ? `?serial=${encodeURIComponent(serialNumber)}` : ''
  const res = await fetch(`${getApiBase()}/api/reports${qs}`, {
    headers: getAuthHeaders()
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Erreur chargement historique')
  return data.reports || []
}

export function getArchivedPdfUrl(reportUid) {
  const deviceToken = localStorage.getItem('device_access_token') || ''
  const adminToken = localStorage.getItem('admin_session_token') || ''
  const tokenParam = adminToken ? `?adminToken=${encodeURIComponent(adminToken)}` : (deviceToken ? `?token=${encodeURIComponent(deviceToken)}` : '')
  return `${getApiBase()}/api/reports/${encodeURIComponent(reportUid)}/pdf${tokenParam}`
}

// ==========================================
// 4. NOTIFICATIONS WEB PUSH
// ==========================================
export async function getVapidPublicKey() {
  try {
    const res = await fetch(`${getApiBase()}/api/push/vapid-public-key`)
    if (res.ok) {
      const data = await res.json()
      return data.publicKey
    }
  } catch (e) {
    console.warn('Impossible de récupérer la clé VAPID dynamiquement, utilisation fallback :', e)
  }
  return 'BD3SSctcsVsnXcS5_vBBj8f-QDHzuCRcF01jmYRhsq-Xb3Yd3AsmdXqZtkcix2Q9faIaWtQb_VgjGpVLI09lRP0'
}

export async function registerPushSubscription(subscription) {
  const res = await fetch(`${getApiBase()}/api/push/subscribe`, {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(subscription)
  })
  return await res.json()
}

export async function sendTestPush() {
  const res = await fetch(`${getApiBase()}/api/push/test`, {
    method: 'POST',
    headers: getAuthHeaders()
  })
  return await res.json()
}

export async function triggerChargeCheck() {
  const res = await fetch(`${getApiBase()}/api/push/check-now`, {
    method: 'POST',
    headers: getAuthHeaders()
  })
  return await res.json()
}
