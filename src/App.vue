<script setup>
import { ref, computed, onMounted, onBeforeUnmount, defineAsyncComponent } from 'vue'
import { useFormStore } from './stores/form'
import { useConfigStore } from './stores/config'
import { useAuthStore } from './stores/auth'
import BarcodeScanner from './components/BarcodeScanner.vue'
import SignaturePad from './components/SignaturePad.vue'
import DynamicForm from './components/DynamicForm.vue'
import EnrollModal from './components/EnrollModal.vue'
import { compressImageFile } from './utils/imageCompressor'
import { subscribeUserToPush, syncPushSubscriptionIfGranted } from './utils/pushService'

// Chargement asynchrone des vues secondaires pour un affichage initial < 100 ms
const ChargeMaintenance = defineAsyncComponent(() => import('./components/ChargeMaintenance.vue'))
const DraftsList = defineAsyncComponent(() => import('./components/DraftsList.vue'))
const AdminPanel = defineAsyncComponent(() => import('./components/AdminPanel.vue'))

const store = useFormStore()
const configStore = useConfigStore()
const authStore = useAuthStore()

const currentTab = ref('form') // 'form' | 'drafts' | 'admin'
const showEnrollModal = ref(false)
const deepLinkSerial = ref('')
const isGenerating = ref(false)

const modes = computed(() => {
  const dynamicModes = (configStore.inspectionModes || []).map(m => ({
    id: m.id,
    label: m.label
  }))
  return [...dynamicModes, { id: 'charge', label: '⚡ Maintien de charge' }]
})

const activeModeConfig = computed(() => configStore.getModeConfig(store.currentMode))

const tryFlushOfflineReports = async () => {
  try {
    const { flushPendingReportsQueue } = await import('./utils/pdfGenerator')
    await flushPendingReportsQueue(store)
  } catch {}
}

onMounted(async () => {
  // 1. Chargement non-bloquant de la config métier, de l'identité permanente et des brouillons
  await Promise.all([
    configStore.initConfig(),
    authStore.initAuth(),
    store.fetchDraftsList()
  ])

  // 2. Gestion des liens profonds depuis une notification Push (?mode=charge&serial=...)
  const params = new URLSearchParams(window.location.search)
  if (params.get('mode') === 'charge') {
    store.currentMode = 'charge'
    if (params.get('serial')) {
      deepLinkSerial.value = params.get('serial')
    }
  }

  // 3. Charger le brouillon le plus récent si pertinent
  if (store.draftsList.length === 0) {
    await store.startNewDraft()
    if (params.get('mode') === 'charge') store.currentMode = 'charge'
  } else if (store.currentMode !== 'charge') {
    const latest = [...store.draftsList].sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))[0]
    await store.loadDraft(latest.id)
  }

  // 4. Resynchronisation silencieuse Push + envoi des éventuels rapports mis en attente hors-ligne
  syncPushSubscriptionIfGranted()
  tryFlushOfflineReports()
  window.addEventListener('online', tryFlushOfflineReports)
})

onBeforeUnmount(() => {
  window.removeEventListener('online', tryFlushOfflineReports)
})

const handlePhotoUpload = async (e, targetRefName) => {
  const file = e.target.files?.[0]
  if (!file) return
  try {
    store[targetRefName] = await compressImageFile(file, { maxDim: 1200, quality: 0.78 })
  } catch (err) {
    console.warn('Erreur compression photo rapport :', err)
  }
}

const handleDownloadPDF = async () => {
  isGenerating.value = true
  try {
    await store.saveCurrentDraft()
    const { generatePDF } = await import('./utils/pdfGenerator')
    await generatePDF(store, store.currentMode, false)
  } finally {
    isGenerating.value = false
  }
}

const handleSendMail = async () => {
  isGenerating.value = true
  try {
    await store.saveCurrentDraft()
    const { generatePDF } = await import('./utils/pdfGenerator')
    const res = await generatePDF(store, store.currentMode, true)
    if (res.success) {
      store.status = res.queuedOffline ? 'a_synchroniser' : 'envoye'
      if (res.reportUid) store.archivedReportUid = res.reportUid
      await store.saveCurrentDraft()
    }
    alert(res.message)
  } finally {
    isGenerating.value = false
  }
}

const startNew = async () => {
  if (confirm('Commencer un nouveau contrôle vierge ? Le contrôle actuel reste dans vos brouillons.')) {
    await store.saveCurrentDraft()
    await store.startNewDraft()
  }
}

const handleStartInspectionFromDevice = async ({ serialNumber, type }) => {
  await store.startNewDraft()
  store.currentMode = 'standard'
  store.serialNumber = serialNumber || ''
  store.typeMateriel = type || ''
  currentTab.value = 'form'
}

const handlePushSubscription = async () => {
  const res = await subscribeUserToPush()
  alert(res.message || res.error)
}
</script>

<template>
  <div>
    <header>
      <div class="header-top">
        <h1 style="margin: 0; text-align: left;">{{ configStore.appName }}</h1>

        <div class="header-actions">
          <!-- Badge utilisateur permanent (zéro reconnexion) ou bouton d'appairage QR -->
          <button
            v-if="authStore.isEnrolled"
            type="button"
            class="user-chip enrolled"
            @click="showEnrollModal = true"
            title="Appareil relié en permanence"
          >
            👤 {{ authStore.currentUser.name }}
          </button>
          <button
            v-else
            type="button"
            class="user-chip"
            @click="showEnrollModal = true"
            title="Associer cet appareil par QR Code"
          >
            📱 QR Équipe
          </button>

          <button
            type="button"
            class="icon-btn"
            @click="handlePushSubscription"
            title="Activer / vérifier les notifications"
          >
            🔔
          </button>

          <button
            type="button"
            class="icon-btn"
            :class="{ selected: currentTab === 'admin' }"
            @click="currentTab = currentTab === 'admin' ? 'form' : 'admin'"
            title="Administration & Scopes"
          >
            ⚙️
          </button>
        </div>
      </div>

      <!-- Invitation douce si l'entreprise utilise les scopes mais que ce téléphone n'a pas encore scanné son QR -->
      <div v-if="authStore.hasTeamConfigured && !authStore.isEnrolled && !authStore.isAdmin" class="enroll-nudge" @click="showEnrollModal = true">
        📱 <strong>Nouvel appareil ?</strong> Cliquez ici pour scanner le QR Code de votre responsable (1 seule fois, zéro mot de passe).
      </div>

      <!-- Système d'onglets principaux -->
      <div class="main-tabs">
        <button
          type="button"
          @click="currentTab = 'form'"
          :class="{ selected: currentTab === 'form' }"
        >
          📝 Contrôle & Parc
        </button>
        <button
          type="button"
          @click="currentTab = 'drafts'"
          :class="{ selected: currentTab === 'drafts' }"
        >
          📁 Rapports ({{ store.draftsList.length }})
        </button>
      </div>

      <div v-if="currentTab === 'form'">
        <div style="text-align: center; margin-bottom: 0.4rem;">
          <span style="font-size: 0.82rem; color: var(--text-muted);">Mode d'intervention :</span>
        </div>
        <div class="maintenance-modes">
          <button
            v-for="mode in modes"
            :key="mode.id"
            type="button"
            @click="store.currentMode = mode.id"
            :class="{ selected: store.currentMode === mode.id }"
          >
            {{ mode.label }}
          </button>
        </div>
      </div>
    </header>

    <main>
      <!-- Onglet Administration -->
      <div v-if="currentTab === 'admin'">
        <AdminPanel />
      </div>

      <!-- Onglet Brouillons & Archives Serveur -->
      <div v-else-if="currentTab === 'drafts'">
        <button type="button" class="action-btn primary" @click="startNew" style="width: 100%; margin-bottom: 1rem;">
          ➕ Démarrer un nouveau contrôle
        </button>
        <DraftsList @load-draft="currentTab = 'form'" />
      </div>

      <!-- Mode Maintien de charge dédié (chargé à la demande avec v-if) -->
      <div v-else-if="store.currentMode === 'charge'">
        <ChargeMaintenance
          :initial-serial="deepLinkSerial"
          @start-inspection-for-device="handleStartInspectionFromDevice"
        />
      </div>

      <!-- Contrôles dynamiques (Standard, Domicile, SAV, ou tout futur mode configuré en JSON) -->
      <div class="card" v-else>
        <!-- Champs clients dynamiques selon le mode -->
        <template v-if="activeModeConfig?.clientFields?.length">
          <div v-for="field in activeModeConfig.clientFields" :key="field.key" class="form-group">
            <label>{{ field.label }}</label>
            <input
              v-if="field.key === 'clientName'"
              :type="field.type || 'text'"
              v-model="store.clientName"
            />
            <input
              v-else-if="field.key === 'clientAddress'"
              :type="field.type || 'text'"
              v-model="store.clientAddress"
            />
            <input
              v-else-if="field.key === 'latestPositioningAcquisition'"
              type="month"
              v-model="store.latestPositioningAcquisition"
              min="2012-01"
            />
            <input
              v-else-if="field.key === 'clientNameSav'"
              :type="field.type || 'text'"
              v-model="store.clientNameSav"
            />
            <input
              v-else
              :type="field.type || 'text'"
              v-model="store.customClientFields[field.key]"
            />
          </div>
        </template>

        <!-- Scanner et N° série -->
        <BarcodeScanner @scanned="(code) => store.serialNumber = code" />

        <div class="form-group" style="margin-top: 1.5rem;">
          <label>Numéro de série lu ou manuel</label>
          <input type="text" v-model="store.serialNumber" />
        </div>

        <!-- Sélection matériel pilotée par le profil métier JSON -->
        <div class="form-group">
          <label>Choisir le type de matériel :</label>
          <select v-model="store.typeMateriel">
            <option value="">-- Sélectionner --</option>
            <option v-for="eq in configStore.equipmentTypes" :key="eq.id" :value="eq.id">
              {{ eq.icon }} {{ eq.label }}
            </option>
          </select>
        </div>

        <!-- Questions Dynamiques -->
        <DynamicForm :mode="store.currentMode" />

        <!-- Notes -->
        <div class="form-group" v-if="store.typeMateriel">
          <label>Notes :</label>
          <textarea v-model="store.notes" rows="4"></textarea>
        </div>

        <!-- Photos automatiquement compressées -->
        <div class="form-group" v-if="store.typeMateriel">
          <label>Photo de l'ensemble :</label>
          <input type="file" accept="image/*" capture="environment" @change="e => handlePhotoUpload(e, 'photoEnsemble')" />
          <img v-if="store.photoEnsemble" :src="store.photoEnsemble" class="preview-img" />
        </div>

        <div class="form-group" v-if="store.typeMateriel">
          <label>Photo de l'étiquette (n° de série) :</label>
          <input type="file" accept="image/*" capture="environment" @change="e => handlePhotoUpload(e, 'photoEtiquette')" />
          <img v-if="store.photoEtiquette" :src="store.photoEtiquette" class="preview-img" />
        </div>

        <div class="form-group" v-if="store.typeMateriel && activeModeConfig?.requireDetailPhoto">
          <label>Photo détails (casse, anomalie...) :</label>
          <input type="file" accept="image/*" capture="environment" @change="e => handlePhotoUpload(e, 'photoDetails')" />
          <img v-if="store.photoDetails" :src="store.photoDetails" class="preview-img" />
        </div>

        <!-- Signature -->
        <div class="form-group" v-if="activeModeConfig?.requireSignature" style="margin-top: 2rem;">
          <label style="text-align: center; margin-bottom: 1rem;">Signature du patient / usager</label>
          <SignaturePad v-model="store.signatureData" />
        </div>

        <div class="submit-stack">
          <button type="button" class="action-btn primary" @click="handleSendMail" :disabled="isGenerating">
            {{ isGenerating ? 'Archivage & Envoi...' : '☁️ Archiver & Envoyer le rapport' }}
          </button>

          <button type="button" class="action-btn" @click="handleDownloadPDF" :disabled="isGenerating">
            ⬇️ Télécharger le PDF seul
          </button>

          <button type="button" class="action-btn danger-outline" @click="startNew">
            🗑️ Démarrer un nouveau contrôle
          </button>
        </div>
      </div>
    </main>

    <EnrollModal
      v-if="showEnrollModal"
      @close="showEnrollModal = false"
    />
  </div>
</template>

<style scoped>
.header-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.75rem;
}
.header-top h1 { font-size: 1.15rem; }
.header-actions { display: flex; align-items: center; gap: 0.35rem; }
.icon-btn { padding: 0.3rem 0.55rem; font-size: 0.85rem; }
.user-chip {
  padding: 0.3rem 0.6rem;
  font-size: 0.78rem;
  font-weight: 600;
  border-radius: 999px;
}
.user-chip.enrolled {
  background: #dcfce7;
  color: #166534;
  border-color: #86efac;
}
.enroll-nudge {
  background: #e0f2fe;
  color: #0369a1;
  border: 1px solid #bae6fd;
  padding: 0.5rem 0.75rem;
  border-radius: var(--radius-md);
  font-size: 0.8rem;
  margin-bottom: 0.75rem;
  cursor: pointer;
  text-align: center;
}
.main-tabs {
  display: flex;
  gap: 0.5rem;
  margin-bottom: 1rem;
  border-bottom: 2px solid var(--border-color);
  padding-bottom: 0.5rem;
}
.main-tabs button {
  flex: 1;
  font-weight: 700;
}
.preview-img {
  max-width: 100%;
  max-height: 280px;
  object-fit: contain;
  margin-top: 0.5rem;
  border-radius: var(--radius-md);
}
.submit-stack {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin-top: 2rem;
}
.danger-outline {
  color: var(--danger);
  border-color: var(--danger);
  margin-top: 0.75rem;
}
</style>
