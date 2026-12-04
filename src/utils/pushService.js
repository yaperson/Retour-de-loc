import { getVapidPublicKey, registerPushSubscription } from './api'

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4)
  const base64 = (base64String + padding)
    .replace(/-/g, '+')
    .replace(/_/g, '/')

  const rawData = window.atob(base64)
  const outputArray = new Uint8Array(rawData.length)

  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i)
  }
  return outputArray
}

async function ensureSubscriptionRegistered() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return { success: false, error: 'Le Service Worker / Push n\'est pas disponible sur cet appareil.' }
  }

  const registration = await navigator.serviceWorker.ready
  const vapidKey = await getVapidPublicKey()
  const expectedKey = urlBase64ToUint8Array(vapidKey)

  let subscription = await registration.pushManager.getSubscription()

  // Si un ancien abonnement utilisait une clé VAPID différente, on le recrée proprement
  if (subscription && subscription.options?.applicationServerKey) {
    const currentKey = new Uint8Array(subscription.options.applicationServerKey)
    const mismatch = currentKey.length !== expectedKey.length || currentKey.some((b, i) => b !== expectedKey[i])
    if (mismatch) {
      try { await subscription.unsubscribe() } catch {}
      subscription = null
    }
  }

  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: expectedKey
    })
  }

  const result = await registerPushSubscription(subscription.toJSON ? subscription.toJSON() : subscription)
  return { success: true, message: result.message || 'Abonnement aux alertes actif !' }
}

export const subscribeUserToPush = async () => {
  if (!('Notification' in window)) {
    return { success: false, error: 'Les notifications ne sont pas supportées par ce navigateur.' }
  }

  let permission = Notification.permission
  if (permission !== 'granted') {
    permission = await Notification.requestPermission()
  }

  if (permission !== 'granted') {
    return { success: false, error: 'Permission refusée dans les paramètres de votre navigateur.' }
  }

  try {
    return await ensureSubscriptionRegistered()
  } catch (error) {
    console.error("Erreur lors de l'abonnement push :", error)
    return { success: false, error: error.message }
  }
}

/**
 * Resynchronise silencieusement l'abonnement Push au démarrage si la permission
 * avait déjà été accordée (évite la perte d'abonnement côté serveur ou après rotation FCM).
 */
export const syncPushSubscriptionIfGranted = async () => {
  if (typeof window === 'undefined' || !('Notification' in window)) return false
  if (Notification.permission !== 'granted') return false
  try {
    const res = await ensureSubscriptionRegistered()
    return res.success
  } catch (err) {
    console.warn('Resynchronisation push silencieuse ignorée :', err.message)
    return false
  }
}
