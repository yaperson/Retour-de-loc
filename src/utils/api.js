// Configuration de l'URL de base de l'API (surchargeable dynamiquement via QR Code d'entreprise !)
const SAVED_CUSTOM_API = typeof localStorage !== 'undefined' ? localStorage.getItem('custom_api_base') : null

export const API_BASE = SAVED_CUSTOM_API || import.meta.env.VITE_API_URL ||
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
    ? 'http://localhost:3000'
    : 'https://hopicile.r32-dev.fr/hopicile-tech')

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
  return `${API_BASE}${urlOrPath.startsWith('/') ? '' : '/'}${urlOrPath}`
}

// ==========================================
// 0. CONFIGURATION MÉTIER DYNAMIQUE (Point 4)
// ==========================================
export async function fetchBusinessConfig() {
  const res = await fetch(`${API_BASE}/api/config`, {
    headers: getAuthHeaders()
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const data = await res.json()
  return data.config
}

// ==========================================
// 1. ENRÔLEMENT ÉQUIPE & AUTH ADMIN (Point 2)
// ==========================================
export async function enrollDeviceAccess(codeOrToken, customApiBase = null) {
  const targetBase = customApiBase || API_BASE
  const res = await fetch(`${targetBase}/api/auth/enroll`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ codeOrToken })
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Code d\'accès invalide ou révoqué')
  return data
}

export async function fetchCurrentUserSession() {
  const res = await fetch(`${API_BASE}/api/auth/me`, {
    headers: getAuthHeaders()
  })
  if (!res.ok) return null
  return await res.json()
}

export async function adminLoginRequest(payload) {
  const res = await fetch(`${API_BASE}/api/admin/login`, {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload)
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Connexion administrateur refusée')
  return data
}

export async function fetchAdminSession() {
  const res = await fetch(`${API_BASE}/api/admin/me`, {
    headers: getAuthHeaders()
  })
  if (!res.ok) return null
  return await res.json()
}

export async function adminLogoutRequest() {
  await fetch(`${API_BASE}/api/admin/logout`, {
    method: 'POST',
    headers: getAuthHeaders()
  }).catch(() => {})
}

export async function fetchAdminUsers() {
  const res = await fetch(`${API_BASE}/api/admin/users`, {
    headers: getAuthHeaders()
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Accès refusé')
  return data
}

export async function createAdminUser(userData) {
  const res = await fetch(`${API_BASE}/api/admin/users`, {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(userData)
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Erreur création utilisateur')
  return data.user
}

export async function updateAdminUser(id, userData) {
  const res = await fetch(`${API_BASE}/api/admin/users/${id}`, {
    method: 'PUT',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(userData)
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Erreur mise à jour utilisateur')
  return data.user
}

export async function revokeAdminUser(id, revokeCompletely = true) {
  const res = await fetch(`${API_BASE}/api/admin/users/${id}/revoke`, {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ revokeCompletely })
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Erreur révocation')
  return data.user
}

export async function importKanbinouTeamRequest() {
  const res = await fetch(`${API_BASE}/api/admin/kanbinou/import-users`, {
    method: 'POST',
    headers: getAuthHeaders()
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Impossible d\'importer l\'équipe Kanbinou')
  return data
}

export async function syncKanbinouResourcesRequest() {
  const res = await fetch(`${API_BASE}/api/admin/kanbinou/sync-devices`, {
    method: 'POST',
    headers: getAuthHeaders()
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Impossible de synchroniser avec Kanbinou')
  return data
}

export async function importExternalCatalogRequest() {
  const res = await fetch(`${API_BASE}/api/admin/import-catalog`, {
    method: 'POST',
    headers: getAuthHeaders()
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
  const url = `${API_BASE}/api/devices${qs ? `?${qs}` : ''}`
  const res = await fetch(url, {
    headers: getAuthHeaders()
  })
  if (!res.ok) throw new Error(`Erreur HTTP ${res.status}`)
  return await res.json()
}

export async function fetchDeviceBySerial(serialNumber) {
  const res = await fetch(`${API_BASE}/api/devices/${encodeURIComponent(serialNumber.trim())}`, {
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
  const res = await fetch(`${API_BASE}/api/devices`, {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(deviceData)
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Erreur lors de la création')
  return data.device
}

export async function updateDevice(serialNumber, patch) {
  const res = await fetch(`${API_BASE}/api/devices/${encodeURIComponent(serialNumber.trim())}`, {
    method: 'PUT',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(patch)
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Erreur lors de la mise à jour')
  return data.device
}

export async function chargeDevice(serialNumber, operator = 'Opérateur', notes = '') {
  const res = await fetch(`${API_BASE}/api/devices/${encodeURIComponent(serialNumber.trim())}/charge`, {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ operator, notes })
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Erreur lors de la charge')
  return data.device
}

// ==========================================
// 3. ARCHIVAGE & TRAÇABILITÉ RAPPORTS (Point 3)
// ==========================================
export async function submitReportToServer(formData) {
  const res = await fetch(`${API_BASE}/api/reports`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: formData
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Erreur lors de l\'enregistrement du rapport')
  return data
}

export async function fetchReportsHistory(serialNumber = '') {
  const qs = serialNumber ? `?serial=${encodeURIComponent(serialNumber)}` : ''
  const res = await fetch(`${API_BASE}/api/reports${qs}`, {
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
  return `${API_BASE}/api/reports/${encodeURIComponent(reportUid)}/pdf${tokenParam}`
}

// ==========================================
// 4. NOTIFICATIONS WEB PUSH
// ==========================================
export async function getVapidPublicKey() {
  try {
    const res = await fetch(`${API_BASE}/api/push/vapid-public-key`)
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
  const res = await fetch(`${API_BASE}/api/push/subscribe`, {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(subscription)
  })
  return await res.json()
}

export async function sendTestPush() {
  const res = await fetch(`${API_BASE}/api/push/test`, {
    method: 'POST',
    headers: getAuthHeaders()
  })
  return await res.json()
}

export async function triggerChargeCheck() {
  const res = await fetch(`${API_BASE}/api/push/check-now`, {
    method: 'POST',
    headers: getAuthHeaders()
  })
  return await res.json()
}
