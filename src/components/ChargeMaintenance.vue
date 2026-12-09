<script setup>
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import localforage from 'localforage'
import BarcodeScanner from './BarcodeScanner.vue'
import {
  fetchDevices,
  fetchDeviceBySerial,
  createDevice,
  deleteDevice,
  chargeDevice,
  sendTestPush,
  triggerChargeCheck,
  resolveMediaUrl,
  getArchivedPdfUrl
} from '../utils/api'
import { subscribeUserToPush } from '../utils/pushService'
import { compressImageFile } from '../utils/imageCompressor'
import { useConfigStore } from '../stores/config'
import { useAuthStore } from '../stores/auth'

const props = defineProps({
  initialSerial: { type: String, default: '' }
})

const emit = defineEmits(['start-inspection-for-device'])

const configStore = useConfigStore()
const authStore = useAuthStore()

const DEVICES_CACHE_KEY = 'devices_list_cache_v2'

// Onglets internes : 'scan' (scanner/fiche) ou 'list' (dashboard du parc)
const activeView = ref('scan')

// États de recherche & scan
const scannedSerial = ref('')
const isSearching = ref(false)
const searchError = ref('')
const currentDevice = ref(null)
const isNewDevice = ref(false)

// Liste globale des appareils pour le dashboard (Stale-While-Revalidate)
const devicesList = ref([])
const isLoadingList = ref(false)
const isRefreshingInBackground = ref(false)
const selectedCategoryFilter = ref('all')
const selectedStatusFilter = ref('all')
const listSearchTerm = ref('')

// Formulaire nouvel appareil (valeurs par défaut tirées du profil métier)
const defaultInterval = computed(() => {
  const def = configStore.chargeIntervals.find(i => i.default)
  return def ? def.days : (configStore.chargeIntervals[0]?.days || 30)
})

const newDeviceForm = ref({
  serialNumber: '',
  type: configStore.batteryEquipmentTypes[0]?.id || 'autre',
  brand: '',
  model: '',
  category: configStore.categories[0]?.id || 'Location',
  intervalDays: 30,
  photoUrl: null,
  notes: ''
})

// Feedback messages
const actionMessage = ref({ type: '', text: '' })
const isSubmitting = ref(false)
const pushStatus = ref(typeof Notification !== 'undefined' ? Notification.permission : 'unsupported')

const showFeedback = (text, type = 'success') => {
  actionMessage.value = { text, type }
  setTimeout(() => {
    actionMessage.value = { text: '', type: '' }
  }, 4000)
}

const playSuccessBeep = () => {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.type = 'sine'
    osc.frequency.setValueAtTime(880, ctx.currentTime)
    osc.frequency.setValueAtTime(1174, ctx.currentTime + 0.1)
    gain.gain.setValueAtTime(0.2, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.3)
    osc.start()
    osc.stop(ctx.currentTime + 0.3)
  } catch {}
}

// ==========================================
// RECHERCHE / SCAN D'UN APPAREIL
// ==========================================
const handleScan = async (code) => {
  if (!code) return
  scannedSerial.value = code.trim()
  await searchDevice(scannedSerial.value)
}

const searchDevice = async (serial) => {
  if (!serial || !serial.trim()) {
    searchError.value = 'Veuillez saisir ou scanner un numéro de série.'
    return
  }

  searchError.value = ''
  isSearching.value = true
  currentDevice.value = null
  isNewDevice.value = false

  try {
    const lookup = await fetchDeviceBySerial(serial.trim())
    if (lookup && !lookup.notFound && lookup.device) {
      currentDevice.value = lookup.device
      isNewDevice.value = false
    } else {
      const sug = lookup?.suggestion || null
      const defaultType = configStore.batteryEquipmentTypes[0]
      isNewDevice.value = true
      currentDevice.value = null
      newDeviceForm.value = {
        serialNumber: serial.trim(),
        type: sug?.type || defaultType?.id || 'autre',
        brand: sug?.brand || '',
        model: sug?.model || '',
        category: sug?.category || configStore.categories[0]?.id || 'Location',
        intervalDays: defaultType?.defaultIntervalDays || defaultInterval.value,
        photoUrl: null,
        notes: ''
      }
      if (sug) {
        showFeedback('✨ Fiche pré-remplie automatiquement depuis le catalogue produits !', 'info')
      }
    }
  } catch (err) {
    searchError.value = "Impossible de joindre le serveur. Vérifiez votre connexion réseau."
    console.error(err)
  } finally {
    isSearching.value = false
  }
}

// Adapte automatiquement l'intervalle par défaut si l'utilisateur change de type d'appareil
watch(() => newDeviceForm.value.type, (newTypeId) => {
  const t = configStore.getEquipmentType(newTypeId)
  if (t?.defaultIntervalDays) {
    newDeviceForm.value.intervalDays = t.defaultIntervalDays
  }
})

// ==========================================
// VALIDATION DE CHARGE ("Appareil chargé")
// ==========================================
const handleMarkAsCharged = async (serial) => {
  if (!serial) return
  isSubmitting.value = true
  try {
    const updated = await chargeDevice(serial, authStore.operatorDisplayName, 'Mise en charge effectuée')
    if (currentDevice.value?.serial_number === serial) {
      currentDevice.value = updated
    }
    playSuccessBeep()
    showFeedback(`✅ Charge enregistrée par ${authStore.operatorDisplayName} pour le N° ${serial} !`, 'success')
    await loadAllDevices(true)
  } catch (err) {
    showFeedback(`❌ Erreur : ${err.message}`, 'error')
  } finally {
    isSubmitting.value = false
  }
}

// ==========================================
// PREMIER ENREGISTREMENT D'UN APPAREIL
// ==========================================
const handleCreateAndCharge = async () => {
  if (!newDeviceForm.value.serialNumber) {
    alert('Le numéro de série est obligatoire.')
    return
  }

  isSubmitting.value = true
  try {
    const created = await createDevice({
      ...newDeviceForm.value,
      operator: authStore.operatorDisplayName,
      logNotes: 'Premier enregistrement en base & première mise en charge'
    })
    currentDevice.value = created
    isNewDevice.value = false
    playSuccessBeep()
    showFeedback(`✅ Appareil ${created.brand || ''} ${created.model || ''} créé et chargé !`, 'success')
    await loadAllDevices(true)
  } catch (err) {
    showFeedback(`❌ Erreur création : ${err.message}`, 'error')
  } finally {
    isSubmitting.value = false
  }
}

// Photo upload compressée (~80 Ko au lieu de 10 Mo !)
const handleDevicePhoto = async (e) => {
  const file = e.target.files?.[0]
  if (!file) return
  try {
    newDeviceForm.value.photoUrl = await compressImageFile(file, { maxDim: 1000, quality: 0.78 })
  } catch (err) {
    console.warn('Compression photo échouée :', err)
  }
}

const resetScan = () => {
  scannedSerial.value = ''
  currentDevice.value = null
  isNewDevice.value = false
  searchError.value = ''
}

const canDeleteDevices = computed(() =>
  authStore.isAdmin || authStore.currentUser?.role === 'manager' || !authStore.hasTeamConfigured
)

const handleDeleteCurrentDevice = async () => {
  if (!currentDevice.value) return
  const sn = currentDevice.value.serial_number
  const label = `${currentDevice.value.brand || ''} ${currentDevice.value.model || currentDevice.value.type}`.trim()
  if (!confirm(`Supprimer définitivement l'appareil « ${label} (${sn}) » du suivi batterie ?\n(Ses éventuels rapports PDF archivés resteront conservés.)`)) {
    return
  }
  isSubmitting.value = true
  try {
    await deleteDevice(sn)
    devicesList.value = devicesList.value.filter(d => d.serial_number !== sn)
    await localforage.setItem(DEVICES_CACHE_KEY, JSON.parse(JSON.stringify(devicesList.value))).catch(() => {})
    resetScan()
    showFeedback(`🗑️ Appareil ${sn} supprimé du suivi.`, 'success')
  } catch (err) {
    showFeedback(`❌ ${err.message}`, 'error')
  } finally {
    isSubmitting.value = false
  }
}

// ==========================================
// DASHBOARD & CACHE INSTANTANÉ (< 50 ms)
// ==========================================
const loadAllDevices = async (silent = false) => {
  // 1. Afficher le cache local immédiatement s'il n'est pas encore en mémoire
  if (devicesList.value.length === 0) {
    try {
      const cached = await localforage.getItem(DEVICES_CACHE_KEY)
      if (Array.isArray(cached) && cached.length > 0) {
        devicesList.value = cached
      }
    } catch {}
  }

  // On ne bloque l'affichage que s'il n'y a vraiment aucune donnée connue
  if (devicesList.value.length === 0 && !silent) {
    isLoadingList.value = true
  } else {
    isRefreshingInBackground.value = true
  }

  try {
    const data = await fetchDevices()
    const freshList = data.devices || []
    devicesList.value = freshList
    await localforage.setItem(DEVICES_CACHE_KEY, JSON.parse(JSON.stringify(freshList)))
  } catch (err) {
    console.warn('Erreur rafraîchissement parc :', err)
  } finally {
    isLoadingList.value = false
    isRefreshingInBackground.value = false
  }
}

const switchToListTab = () => {
  activeView.value = 'list'
  loadAllDevices(true) // Rafraîchit en arrière-plan sans vider l'écran !
}

const filteredDevices = computed(() => {
  return devicesList.value.filter(d => {
    if (selectedCategoryFilter.value !== 'all' && d.category !== selectedCategoryFilter.value) {
      return false
    }
    if (selectedStatusFilter.value !== 'all' && d.status !== selectedStatusFilter.value) {
      return false
    }
    if (listSearchTerm.value.trim()) {
      const term = listSearchTerm.value.toLowerCase()
      const matchSerial = (d.serial_number || '').toLowerCase().includes(term)
      const matchBrand = (d.brand || '').toLowerCase().includes(term)
      const matchModel = (d.model || '').toLowerCase().includes(term)
      const matchOwner = (d.assigned_user_name || '').toLowerCase().includes(term)
      return matchSerial || matchBrand || matchModel || matchOwner
    }
    return true
  })
})

const stats = computed(() => {
  const overdue = devicesList.value.filter(d => d.status === 'overdue').length
  const warning = devicesList.value.filter(d => d.status === 'warning').length
  const ok = devicesList.value.filter(d => d.status === 'ok').length
  return { overdue, warning, ok, total: devicesList.value.length }
})

const selectDeviceFromList = async (serial) => {
  activeView.value = 'scan'
  scannedSerial.value = serial
  await searchDevice(serial)
}

// ==========================================
// NOTIFICATIONS PUSH & CRON
// ==========================================
const handleEnablePush = async () => {
  const res = await subscribeUserToPush()
  if (res.success) {
    pushStatus.value = 'granted'
    showFeedback(res.message, 'success')
  } else {
    showFeedback(res.error || "Échec de l'abonnement push", 'error')
  }
}

const handleTestPush = async () => {
  try {
    // S'assure d'abord que l'abonnement est bien synchronisé côté serveur
    await subscribeUserToPush()
    const res = await sendTestPush()
    showFeedback(res.message || 'Notification de test envoyée !', 'success')
  } catch (err) {
    showFeedback('Erreur test push : ' + err.message, 'error')
  }
}

const handleCheckCharges = async () => {
  try {
    const res = await triggerChargeCheck()
    showFeedback(res.message || 'Vérification effectuée.', 'info')
    await loadAllDevices(true)
  } catch (err) {
    showFeedback('Erreur vérification : ' + err.message, 'error')
  }
}

const formatDate = (isoString) => {
  if (!isoString) return 'Inconnue'
  try {
    const d = new Date(isoString)
    return d.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    })
  } catch {
    return isoString
  }
}

const getTypeLabel = (typeKey) => configStore.getEquipmentLabel(typeKey, true)

// Réception de clic sur notification Push quand l'app est déjà ouverte
const onSwMessage = (event) => {
  if (event.data?.type === 'PUSH_NOTIFICATION_CLICK' && event.data.serialNumber) {
    selectDeviceFromList(event.data.serialNumber)
  }
}

watch(() => props.initialSerial, (sn) => {
  if (sn) selectDeviceFromList(sn)
})

// Recharge le parc si l'utilisateur vient de s'enrôler par QR Code (mise à jour de son scope)
watch(() => authStore.currentUser?.id, () => {
  loadAllDevices(true)
})

onMounted(async () => {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', onSwMessage)
  }
  await loadAllDevices()
  if (props.initialSerial) {
    await selectDeviceFromList(props.initialSerial)
  }
})

onBeforeUnmount(() => {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.removeEventListener('message', onSwMessage)
  }
})
</script>

<template>
  <div class="charge-maintenance-container">
    <!-- Bannière Notification Feedback -->
    <div v-if="actionMessage.text" class="alert-banner" :class="actionMessage.type">
      {{ actionMessage.text }}
    </div>

    <!-- Barre d'outils supérieure : Onglets & Notifications -->
    <div class="sub-nav-bar">
      <div class="sub-nav-tabs">
        <button
          type="button"
          :class="{ active: activeView === 'scan' }"
          @click="activeView = 'scan'"
        >
          ⚡ Scanner / Recharger
        </button>
        <button
          type="button"
          :class="{ active: activeView === 'list' }"
          @click="switchToListTab"
        >
          📋 Mon Parc ({{ stats.total }})
          <span v-if="stats.overdue > 0" class="badge-mini danger">{{ stats.overdue }}</span>
        </button>
      </div>

      <!-- Actions Rapides Push -->
      <div class="push-actions">
        <button
          v-if="pushStatus !== 'granted'"
          type="button"
          class="btn-sm btn-outline"
          @click="handleEnablePush"
          title="Activer les alertes push sur cet appareil"
        >
          🔔 Activer alertes
        </button>
        <div v-else class="push-granted-group">
          <span class="badge-pill success" @click="handleEnablePush" style="cursor:pointer;" title="Cliquer pour resynchroniser l'abonnement">
            🔔 Alertes actives
          </span>
          <button type="button" class="btn-xs" @click="handleTestPush" title="Tester la notification">
            Test
          </button>
          <button type="button" class="btn-xs" @click="handleCheckCharges" title="Vérifier les retards maintenant">
            Contrôler
          </button>
        </div>
      </div>
    </div>

    <!-- ============================================================== -->
    <!-- VUE 1 : SCAN & GESTION RAPIDE D'UN APPAREIL                    -->
    <!-- ============================================================== -->
    <div v-if="activeView === 'scan'" class="scan-view">
      <!-- Scanner de code-barres / Saisie -->
      <div class="card" v-if="!currentDevice && !isNewDevice">
        <h2 class="card-title">🔍 Identifier l'appareil à charger</h2>
        <p class="card-subtitle">
          Scannez le code-barres de l'appareil (ou saisissez manuellement son numéro de série).
        </p>

        <BarcodeScanner @scanned="handleScan" />

        <div class="manual-input-row" style="margin-top: 1.5rem;">
          <input
            type="text"
            v-model="scannedSerial"
            placeholder="Ex : SN-2024-9842 ou code-barres..."
            @keyup.enter="searchDevice(scannedSerial)"
          />
          <button
            type="button"
            class="action-btn primary"
            :disabled="isSearching || !scannedSerial"
            @click="searchDevice(scannedSerial)"
          >
            {{ isSearching ? 'Recherche...' : 'Valider' }}
          </button>
        </div>

        <div v-if="searchError" class="error-text" style="margin-top: 0.75rem;">
          {{ searchError }}
        </div>
      </div>

      <!-- CAS A : APPAREIL TROUVÉ EN BASE DE DONNÉES -->
      <div v-if="currentDevice" class="device-card card">
        <div class="device-header">
          <div class="device-main-info">
            <div class="badges-wrap">
              <span class="type-badge">{{ getTypeLabel(currentDevice.type) }}</span>
              <span class="category-badge" :class="currentDevice.category === 'Démo' ? 'demo' : 'location'">
                {{ currentDevice.category || 'Location' }}
              </span>
              <span v-if="currentDevice.assigned_user_name" class="owner-badge">
                👤 {{ currentDevice.assigned_user_name }}
              </span>
            </div>
            <h2 class="device-name">
              {{ currentDevice.brand || '' }} {{ currentDevice.model || 'Équipement suivi' }}
            </h2>
            <div class="device-serial">
              N° de série : <strong>{{ currentDevice.serial_number }}</strong>
            </div>
          </div>

          <div v-if="currentDevice.photo_url" class="device-photo-thumb">
            <img :src="resolveMediaUrl(currentDevice.photo_url)" alt="Photo appareil" loading="lazy" />
          </div>
        </div>

        <!-- Statut de batterie avec indicateur clair -->
        <div class="battery-status-box" :class="currentDevice.status">
          <div class="status-indicator">
            <span v-if="currentDevice.status === 'overdue'" class="status-icon">🔴</span>
            <span v-else-if="currentDevice.status === 'warning'" class="status-icon">🟠</span>
            <span v-else class="status-icon">🟢</span>
            <div class="status-texts">
              <strong v-if="currentDevice.status === 'overdue'">
                Recharge en retard de {{ Math.abs(currentDevice.daysRemaining) }} jour(s) !
              </strong>
              <strong v-else-if="currentDevice.status === 'warning'">
                À recharger dans {{ currentDevice.daysRemaining }} jour(s)
              </strong>
              <strong v-else>
                Batterie à jour (Prochaine charge dans {{ currentDevice.daysRemaining }} jours)
              </strong>
              <div class="charge-meta-dates">
                <span>Dernière charge : <strong>{{ formatDate(currentDevice.last_charge_date) }}</strong></span>
                <span>• Échéance : <strong>{{ formatDate(currentDevice.next_charge_date) }}</strong></span>
                <span>• Cycle : tous les <strong>{{ currentDevice.interval_days }} jours</strong></span>
              </div>
            </div>
          </div>
        </div>

        <!-- GROS BOUTON D'ACTION : APPAREIL CHARGÉ -->
        <div class="action-charge-section">
          <button
            type="button"
            class="charge-submit-btn"
            :disabled="isSubmitting"
            @click="handleMarkAsCharged(currentDevice.serial_number)"
          >
            ⚡ APPAREIL CHARGÉ (Mettre à jour)
          </button>
          <p class="charge-hint">
            Cliquez dès que l'appareil a été rechargé ou branché au secteur. Cela réinitialise le délai à {{ currentDevice.interval_days }} jours.
          </p>
          <button
            type="button"
            class="action-btn"
            style="margin-top: 0.75rem; width: 100%;"
            @click="emit('start-inspection-for-device', { serialNumber: currentDevice.serial_number, type: currentDevice.type })"
          >
            📝 Créer un rapport de contrôle pour cet appareil
          </button>
        </div>

        <!-- Historique des Rapports de Contrôle archivés sur cet appareil (Point 3) -->
        <div class="charge-history-section">
          <h3>📄 Rapports de contrôle archivés ({{ currentDevice.reports?.length || 0 }})</h3>
          <div v-if="!currentDevice.reports || currentDevice.reports.length === 0" class="empty-hint">
            Aucun rapport de contrôle archivé pour ce numéro de série.
          </div>
          <ul v-else class="history-list">
            <li v-for="rep in currentDevice.reports" :key="rep.report_uid" class="history-item report-item">
              <div class="report-item-info">
                <span class="history-date">📅 {{ formatDate(rep.created_at) }}</span>
                <span class="badge-mode">{{ rep.mode.toUpperCase() }}</span>
                <span v-if="rep.has_anomaly" class="badge-anomaly">⚠️ Anomalie</span>
                <span class="history-op">👤 {{ rep.operator_name }}</span>
                <span v-if="rep.client_name" class="history-note">Usager : {{ rep.client_name }}</span>
              </div>
              <a
                v-if="rep.pdf_filename"
                :href="getArchivedPdfUrl(rep.report_uid)"
                target="_blank"
                rel="noopener"
                class="btn-pdf-link"
              >
                📥 PDF
              </a>
            </li>
          </ul>
        </div>

        <!-- Historique des dernières charges -->
        <div class="charge-history-section">
          <h3>⚡ Historique des recharges</h3>
          <div v-if="!currentDevice.logs || currentDevice.logs.length === 0" class="empty-hint">
            Aucun historique précédent enregistré.
          </div>
          <ul v-else class="history-list">
            <li v-for="(log, idx) in currentDevice.logs" :key="log.id || idx" class="history-item">
              <span class="history-date">📅 {{ formatDate(log.charged_at) }}</span>
              <span class="history-op">👤 {{ log.operator || 'Opérateur' }}</span>
              <span v-if="log.notes" class="history-note">💬 {{ log.notes }}</span>
            </li>
          </ul>
        </div>

        <div style="display: flex; gap: 0.5rem; flex-wrap: wrap; margin-top: 1rem;">
          <button type="button" class="btn-back" style="flex: 1; margin-top: 0;" @click="resetScan">
            🔄 Scanner un autre appareil
          </button>
          <button
            v-if="canDeleteDevices"
            type="button"
            class="btn-back btn-delete-device"
            style="margin-top: 0;"
            :disabled="isSubmitting"
            @click="handleDeleteCurrentDevice"
          >
            🗑️ Supprimer du suivi
          </button>
        </div>
      </div>

      <!-- CAS B : NOUVEL APPAREIL NON TROUVÉ EN BASE (PREMIER SCAN) -->
      <div v-if="isNewDevice" class="new-device-card card">
        <div class="new-device-header">
          <span class="badge-new">✨ Nouveau produit détecté</span>
          <h2>Enregistrement du matériel</h2>
          <p class="subtitle">
            Ce numéro de série n'est pas encore suivi. Renseignez ces informations pour l'ajouter au parc.
          </p>
        </div>

        <form @submit.prevent="handleCreateAndCharge" class="new-device-form">
          <div class="form-group">
            <label>Numéro de série lu :</label>
            <input
              type="text"
              v-model="newDeviceForm.serialNumber"
              required
              class="highlight-input"
            />
          </div>

          <div class="form-group">
            <label>Type d'équipement :</label>
            <select v-model="newDeviceForm.type" required>
              <option v-for="t in configStore.batteryEquipmentTypes" :key="t.id" :value="t.id">
                {{ t.icon }} {{ t.label }}
              </option>
            </select>
          </div>

          <div class="form-row">
            <div class="form-group flex-1">
              <label>Marque :</label>
              <input
                type="text"
                v-model="newDeviceForm.brand"
                placeholder="Ex : Invacare, Arjo, Meyra..."
              />
            </div>
            <div class="form-group flex-1">
              <label>Modèle :</label>
              <input
                type="text"
                v-model="newDeviceForm.model"
                placeholder="Ex : Birdie Evo, Salsa M2..."
              />
            </div>
          </div>

          <div class="form-group">
            <label>Catégorie de parc :</label>
            <div class="radio-pill-group">
              <label
                v-for="cat in configStore.categories"
                :key="cat.id"
                :class="{ selected: newDeviceForm.category === cat.id }"
              >
                <input type="radio" :value="cat.id" v-model="newDeviceForm.category" />
                {{ cat.icon }} {{ cat.label }}
              </label>
            </div>
          </div>

          <div class="form-group">
            <label>Fréquence de charge recommandée :</label>
            <div class="radio-pill-group">
              <label
                v-for="intv in configStore.chargeIntervals"
                :key="intv.days"
                :class="{ selected: newDeviceForm.intervalDays === intv.days }"
              >
                <input type="radio" :value="intv.days" v-model="newDeviceForm.intervalDays" />
                {{ intv.label }}
              </label>
            </div>
          </div>

          <div class="form-group">
            <label>Photo de l'appareil (Optionnelle, compressée automatiquement) :</label>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              @change="handleDevicePhoto"
            />
            <div v-if="newDeviceForm.photoUrl" class="photo-preview-box">
              <img :src="newDeviceForm.photoUrl" alt="Aperçu photo" />
            </div>
          </div>

          <div class="form-group">
            <label>Notes / Emplacement :</label>
            <textarea
              v-model="newDeviceForm.notes"
              rows="2"
              placeholder="Ex : Rangé atelier allée 3, batterie neuve..."
            ></textarea>
          </div>

          <div class="form-actions">
            <button
              type="submit"
              class="action-btn primary large-btn"
              :disabled="isSubmitting"
            >
              ✅ Enregistrer & Valider la 1ère charge
            </button>
            <button
              type="button"
              class="action-btn"
              @click="resetScan"
            >
              Annuler
            </button>
          </div>
        </form>
      </div>
    </div>

    <!-- ============================================================== -->
    <!-- VUE 2 : TABLEAU DE BORD DU PARC MATÉRIEL (DASHBOARD)           -->
    <!-- ============================================================== -->
    <div v-if="activeView === 'list'" class="dashboard-view">
      <!-- Compteurs Statistiques -->
      <div class="stats-row">
        <div
          class="stat-card danger"
          :class="{ active: selectedStatusFilter === 'overdue' }"
          @click="selectedStatusFilter = selectedStatusFilter === 'overdue' ? 'all' : 'overdue'"
        >
          <span class="stat-number">{{ stats.overdue }}</span>
          <span class="stat-label">🔴 En retard</span>
        </div>
        <div
          class="stat-card warning"
          :class="{ active: selectedStatusFilter === 'warning' }"
          @click="selectedStatusFilter = selectedStatusFilter === 'warning' ? 'all' : 'warning'"
        >
          <span class="stat-number">{{ stats.warning }}</span>
          <span class="stat-label">🟠 Bientôt (≤5j)</span>
        </div>
        <div
          class="stat-card success"
          :class="{ active: selectedStatusFilter === 'ok' }"
          @click="selectedStatusFilter = selectedStatusFilter === 'ok' ? 'all' : 'ok'"
        >
          <span class="stat-number">{{ stats.ok }}</span>
          <span class="stat-label">🟢 À jour</span>
        </div>
      </div>

      <!-- Filtres et Recherche -->
      <div class="filters-card card">
        <div class="filter-controls">
          <input
            type="text"
            v-model="listSearchTerm"
            placeholder="Rechercher par n° de série, marque, modèle ou responsable..."
            class="search-input"
          />

          <div class="category-filters">
            <button
              type="button"
              :class="{ selected: selectedCategoryFilter === 'all' }"
              @click="selectedCategoryFilter = 'all'"
            >
              Tous ({{ devicesList.length }})
            </button>
            <button
              v-for="cat in configStore.categories"
              :key="cat.id"
              type="button"
              :class="{ selected: selectedCategoryFilter === cat.id }"
              @click="selectedCategoryFilter = cat.id"
            >
              {{ cat.icon }} {{ cat.id }}
            </button>
            <span v-if="isRefreshingInBackground" class="sync-indicator">🔄 Synchro...</span>
          </div>
        </div>
      </div>

      <!-- Liste des appareils -->
      <div v-if="isLoadingList" class="loading-state">
        Chargement du parc matériel...
      </div>

      <div v-else-if="filteredDevices.length === 0" class="empty-state card">
        <p>Aucun appareil ne correspond aux filtres sélectionnés.</p>
        <button
          v-if="selectedCategoryFilter !== 'all' || selectedStatusFilter !== 'all' || listSearchTerm"
          type="button"
          class="action-btn"
          @click="selectedCategoryFilter = 'all'; selectedStatusFilter = 'all'; listSearchTerm = '';"
        >
          Réinitialiser les filtres
        </button>
      </div>

      <div v-else class="devices-grid">
        <div
          v-for="d in filteredDevices"
          :key="d.id"
          class="device-grid-card card"
          :class="d.status"
          @click="selectDeviceFromList(d.serial_number)"
        >
          <div class="grid-card-top">
            <span class="type-pill">{{ getTypeLabel(d.type) }}</span>
            <span class="category-pill" :class="d.category === 'Démo' ? 'demo' : 'location'">
              {{ d.category }}
            </span>
          </div>

          <h3 class="grid-card-title">
            {{ d.brand || '' }} {{ d.model || 'Équipement suivi' }}
          </h3>
          <div class="grid-card-serial">
            N° : <strong>{{ d.serial_number }}</strong>
          </div>

          <div class="grid-card-meta-badges" v-if="d.assigned_user_name || d.reports_count > 0">
            <span v-if="d.assigned_user_name" class="owner-pill">👤 {{ d.assigned_user_name }}</span>
            <span v-if="d.reports_count > 0" class="report-pill">📄 {{ d.reports_count }} rapport(s)</span>
          </div>

          <div class="grid-card-status">
            <span v-if="d.status === 'overdue'" class="status-badge danger">
              🔴 Retard : {{ Math.abs(d.daysRemaining) }}j
            </span>
            <span v-else-if="d.status === 'warning'" class="status-badge warning">
              🟠 Charge sous {{ d.daysRemaining }}j
            </span>
            <span v-else class="status-badge success">
              🟢 OK (dans {{ d.daysRemaining }}j)
            </span>
          </div>

          <div class="grid-card-dates">
            <span>Dernière charge : {{ formatDate(d.last_charge_date) }}</span>
          </div>

          <div class="grid-card-actions" @click.stop>
            <button
              type="button"
              class="btn-fast-charge"
              @click="handleMarkAsCharged(d.serial_number)"
              title="Marquer comme chargé maintenant"
            >
              ⚡ Marquer chargé
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.charge-maintenance-container {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.alert-banner {
  padding: 0.75rem 1rem;
  border-radius: var(--radius-md);
  font-weight: 500;
  font-size: 0.95rem;
  text-align: center;
}
.alert-banner.success { background-color: #dcfce7; color: #166534; border: 1px solid #86efac; }
.alert-banner.error { background-color: #fee2e2; color: #991b1b; border: 1px solid #fca5a5; }
.alert-banner.info { background-color: #e0f2fe; color: #075985; border: 1px solid #bae6fd; }

.sub-nav-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.75rem;
  background: white;
  padding: 0.5rem 0.75rem;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-color);
}
.sub-nav-tabs {
  display: flex;
  gap: 0.5rem;
}
.sub-nav-tabs button {
  border: none;
  background: none;
  padding: 0.5rem 0.75rem;
  font-weight: 600;
  border-radius: var(--radius-md);
  color: var(--text-muted);
}
.sub-nav-tabs button.active {
  background-color: var(--primary-color);
  color: white;
}
.badge-mini {
  display: inline-block;
  padding: 0.1rem 0.4rem;
  border-radius: 999px;
  font-size: 0.75rem;
  margin-left: 0.3rem;
}
.badge-mini.danger { background: #ef4444; color: white; }

.push-actions { display: flex; align-items: center; gap: 0.4rem; }
.push-granted-group { display: flex; align-items: center; gap: 0.35rem; flex-wrap: wrap; }
.btn-sm { padding: 0.35rem 0.65rem; font-size: 0.8rem; }
.btn-xs { padding: 0.25rem 0.5rem; font-size: 0.75rem; background: #f1f5f9; }
.badge-pill.success {
  font-size: 0.75rem;
  padding: 0.2rem 0.55rem;
  border-radius: 999px;
  background: #dcfce7;
  color: #166534;
  font-weight: 600;
}

.card-title { font-size: 1.15rem; margin-bottom: 0.25rem; }
.card-subtitle { font-size: 0.875rem; color: var(--text-muted); margin-bottom: 1rem; }

.manual-input-row { display: flex; gap: 0.5rem; }
.manual-input-row input { flex: 1; }
.error-text { color: var(--danger); font-size: 0.875rem; font-weight: 500; }

/* Device Card */
.device-header {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  align-items: flex-start;
  margin-bottom: 1rem;
}
.badges-wrap { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-bottom: 0.4rem; }
.type-badge, .category-badge, .owner-badge {
  display: inline-block;
  font-size: 0.75rem;
  padding: 0.2rem 0.55rem;
  border-radius: 6px;
  font-weight: 600;
}
.type-badge { background: #f1f5f9; color: #334155; }
.category-badge.location { background: #e0f2fe; color: #0369a1; }
.category-badge.demo { background: #fae8ff; color: #86198f; }
.owner-badge { background: #fef3c7; color: #92400e; }

.device-name { font-size: 1.25rem; margin: 0.25rem 0; }
.device-serial { font-size: 0.9rem; color: var(--text-muted); }
.device-photo-thumb img {
  width: 84px;
  height: 84px;
  object-fit: cover;
  border-radius: 8px;
  border: 1px solid var(--border-color);
}

.battery-status-box {
  padding: 1rem;
  border-radius: var(--radius-md);
  margin-bottom: 1.25rem;
  border-left: 5px solid #10b981;
  background: #f0fdf4;
}
.battery-status-box.warning { border-left-color: #f59e0b; background: #fffbeb; }
.battery-status-box.overdue { border-left-color: #ef4444; background: #fef2f2; }
.status-indicator { display: flex; gap: 0.75rem; align-items: center; }
.status-icon { font-size: 1.5rem; }
.charge-meta-dates {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  font-size: 0.8rem;
  color: var(--text-muted);
  margin-top: 0.25rem;
}

.action-charge-section { text-align: center; margin-bottom: 1.5rem; }
.charge-submit-btn {
  width: 100%;
  padding: 1rem;
  font-size: 1.05rem;
  font-weight: 700;
  background: linear-gradient(135deg, #10b981, #059669);
  color: white;
  border: none;
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-md);
}
.charge-submit-btn:hover { opacity: 0.95; }
.charge-hint { font-size: 0.8rem; color: var(--text-muted); margin-top: 0.4rem; }

.charge-history-section {
  border-top: 1px solid var(--border-color);
  padding-top: 1rem;
  margin-top: 1rem;
}
.charge-history-section h3 { font-size: 0.95rem; margin-bottom: 0.6rem; }
.empty-hint { font-size: 0.85rem; color: var(--text-muted); font-style: italic; }
.history-list { list-style: none; display: flex; flex-direction: column; gap: 0.5rem; }
.history-item {
  display: flex;
  flex-wrap: wrap;
  gap: 0.6rem;
  align-items: center;
  padding: 0.5rem 0.75rem;
  background: var(--bg-color);
  border-radius: 6px;
  font-size: 0.82rem;
}
.report-item { justify-content: space-between; }
.report-item-info { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
.badge-mode {
  background: #e0f2fe;
  color: #0369a1;
  padding: 0.1rem 0.4rem;
  border-radius: 4px;
  font-weight: 600;
  font-size: 0.72rem;
}
.badge-anomaly {
  background: #fee2e2;
  color: #991b1b;
  padding: 0.1rem 0.4rem;
  border-radius: 4px;
  font-weight: 600;
  font-size: 0.72rem;
}
.btn-pdf-link {
  text-decoration: none;
  background: var(--primary-color);
  color: white;
  padding: 0.25rem 0.6rem;
  border-radius: 6px;
  font-weight: 600;
  font-size: 0.78rem;
}
.btn-back { width: 100%; margin-top: 1rem; }

/* New device form */
.badge-new {
  display: inline-block;
  background: #dbeafe;
  color: #1e40af;
  padding: 0.2rem 0.6rem;
  border-radius: 999px;
  font-size: 0.78rem;
  font-weight: 600;
  margin-bottom: 0.4rem;
}
.subtitle { font-size: 0.875rem; color: var(--text-muted); margin-bottom: 1rem; }
.form-row { display: flex; gap: 0.75rem; flex-wrap: wrap; }
.flex-1 { flex: 1; min-width: 140px; }
.radio-pill-group { display: flex; gap: 0.5rem; flex-wrap: wrap; }
.radio-pill-group label {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.45rem 0.75rem;
  border: 1px solid var(--border-color);
  border-radius: 999px;
  cursor: pointer;
  font-size: 0.85rem;
  background: var(--bg-color);
}
.radio-pill-group label input { display: none; }
.radio-pill-group label.selected {
  background: var(--primary-color);
  color: white;
  border-color: var(--primary-color);
}
.photo-preview-box img {
  max-height: 150px;
  border-radius: 8px;
  margin-top: 0.5rem;
}
.form-actions { display: flex; gap: 0.5rem; margin-top: 1rem; flex-wrap: wrap; }
.large-btn { flex: 1; }

/* Dashboard */
.stats-row {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 0.75rem;
}
.stat-card {
  background: white;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  padding: 0.75rem;
  text-align: center;
  cursor: pointer;
}
.stat-card.active { outline: 2px solid var(--primary-color); }
.stat-number { display: block; font-size: 1.5rem; font-weight: 800; }
.stat-label { font-size: 0.78rem; color: var(--text-muted); }

.filter-controls { display: flex; flex-direction: column; gap: 0.75rem; }
.category-filters { display: flex; gap: 0.4rem; flex-wrap: wrap; align-items: center; }
.sync-indicator { font-size: 0.75rem; color: var(--text-muted); margin-left: auto; }
.loading-state, .empty-state { text-align: center; padding: 2rem; color: var(--text-muted); }

.devices-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 0.85rem;
}
.device-grid-card {
  margin-bottom: 0;
  padding: 1rem;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  border-left: 4px solid #10b981;
}
.device-grid-card.warning { border-left-color: #f59e0b; }
.device-grid-card.overdue { border-left-color: #ef4444; }
.grid-card-top { display: flex; justify-content: space-between; font-size: 0.75rem; }
.type-pill { color: var(--text-muted); font-weight: 600; }
.category-pill { padding: 0.1rem 0.45rem; border-radius: 4px; font-weight: 600; background: #e0f2fe; color: #0369a1; }
.category-pill.demo { background: #fae8ff; color: #86198f; }
.grid-card-title { font-size: 1rem; margin: 0; }
.grid-card-serial { font-size: 0.82rem; color: var(--text-muted); }
.grid-card-meta-badges { display: flex; gap: 0.35rem; flex-wrap: wrap; }
.owner-pill { font-size: 0.72rem; background: #fef3c7; color: #92400e; padding: 0.1rem 0.4rem; border-radius: 4px; font-weight: 600; }
.report-pill { font-size: 0.72rem; background: #f1f5f9; color: #334155; padding: 0.1rem 0.4rem; border-radius: 4px; font-weight: 600; }
.status-badge { display: inline-block; font-size: 0.78rem; font-weight: 600; padding: 0.2rem 0.5rem; border-radius: 4px; }
.status-badge.danger { background: #fee2e2; color: #991b1b; }
.status-badge.warning { background: #fef3c7; color: #92400e; }
.status-badge.success { background: #dcfce7; color: #166534; }
.grid-card-dates { font-size: 0.75rem; color: var(--text-muted); }
.grid-card-actions { margin-top: auto; padding-top: 0.4rem; }
.btn-fast-charge {
  width: 100%;
  background: #ecfdf5;
  color: #065f46;
  border: 1px solid #a7f3d0;
  font-weight: 600;
  font-size: 0.82rem;
  padding: 0.4rem;
}
.btn-fast-charge:hover { background: #d1fae5; }
.btn-delete-device {
  color: #b91c1c;
  border-color: #fecaca;
  background: #fef2f2;
}
.btn-delete-device:hover { background: #fee2e2; }
</style>
