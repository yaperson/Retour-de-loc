// =============================================================================
// Service Worker Maître (injectManifest)
// IMPORTANT : Les écouteurs `push` et `notificationclick` DOIVENT être attachés
// de manière synchrone dès la toute première évaluation du script afin que le
// navigateur mobile/desktop affiche les notifications même application FERMÉE.
// =============================================================================

import { clientsClaim } from 'workbox-core'
import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching'

// 1. Écouteur PUSH synchrone au niveau racine (réveil à froid garanti)
self.addEventListener('push', (event) => {
  let data = {}
  if (event.data) {
    try {
      data = event.data.json()
    } catch {
      data = { body: event.data.text() }
    }
  }

  const title = data.title || '⚠️ Maintien de charge requis'
  const serial = data.data?.serialNumber || ''
  const targetUrl = data.url || (serial ? `./?mode=charge&serial=${encodeURIComponent(serial)}` : './?mode=charge')

  const options = {
    body: data.body || 'Un appareil nécessite une mise en charge de sa batterie.',
    icon: './pwa-192x192.png',
    badge: './pwa-badge-96x96.png',
    vibrate: [250, 120, 250],
    tag: data.tag || (serial ? `charge-${serial}` : 'charge-reminder'),
    renotify: true,
    requireInteraction: Boolean(data.requireInteraction ?? true),
    data: {
      url: targetUrl,
      serialNumber: serial
    }
  }

  event.waitUntil(self.registration.showNotification(title, options))
})

// 2. Clic sur une notification : ouvre ou focalise l'app directement sur l'appareil concerné
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const targetUrl = new URL(event.notification.data?.url || './', self.location.origin + self.location.pathname.replace(/sw\.js$/, '')).href

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.postMessage({
            type: 'PUSH_NOTIFICATION_CLICK',
            serialNumber: event.notification.data?.serialNumber || null,
            url: targetUrl
          })
          return client.focus()
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl)
      }
    })
  )
})

// 3. Renouvellement automatique si le navigateur fait tourner la clé d'abonnement Push
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const appServerKey = event.oldSubscription?.options?.applicationServerKey
        if (!appServerKey) return
        const newSub = await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: appServerKey
        })
        // Notifie les fenêtres ouvertes ou stocke pour resync au prochain réveil
        const allClients = await self.clients.matchAll({ includeUncontrolled: true })
        for (const c of allClients) {
          c.postMessage({ type: 'PUSH_SUBSCRIPTION_CHANGED', subscription: newSub.toJSON() })
        }
      } catch (err) {
        console.warn('[SW] Échec renouvellement abonnement push :', err)
      }
    })()
  )
})

// 4. Cycle de vie immédiat & Précache Workbox
self.skipWaiting()
clientsClaim()
cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST || [])
