<script setup>
import { ref, computed, onMounted } from 'vue'
import { useFormStore } from '../stores/form'
import { fetchReportsHistory, getArchivedPdfUrl } from '../utils/api'

const store = useFormStore()
const activeSource = ref('local') // 'local' (Brouillons appareil) | 'server' (Archives centralisées)
const filterStatus = ref('all')

// Archives centralisées serveur (Point 3)
const serverReports = ref([])
const isLoadingServer = ref(false)
const serverSearch = ref('')

const emit = defineEmits(['load-draft'])

const loadServerReports = async () => {
  isLoadingServer.value = true
  try {
    serverReports.value = await fetchReportsHistory()
  } catch (err) {
    console.warn('Impossible de charger les archives serveur :', err.message)
  } finally {
    isLoadingServer.value = false
  }
}

onMounted(async () => {
  await store.fetchDraftsList()
  loadServerReports()
})

const formatDate = (isoString) => {
  if (!isoString) return ''
  const dt = new Date(isoString)
  return dt.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })
}

const selectDraft = async (id) => {
  await store.loadDraft(id)
  emit('load-draft')
}

const deleteDraft = async (id) => {
  if (confirm('Voulez-vous vraiment supprimer ce brouillon local ?')) {
    await store.deleteDraft(id)
  }
}

const isSent = (draft) => draft.status === 'envoye' || draft.status === 'termine'
const isQueued = (draft) => draft.status === 'a_synchroniser'

const markCompleted = async (id) => {
  await store.updateDraftStatus(id, 'envoye')
}

const reopenDraft = async (id) => {
  await store.updateDraftStatus(id, 'en_cours')
}

const filteredDrafts = computed(() => {
  const sorted = [...store.draftsList].sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))
  if (filterStatus.value === 'all') return sorted
  if (filterStatus.value === 'envoye') return sorted.filter(d => isSent(d))
  return sorted.filter(d => !isSent(d))
})

const filteredServerReports = computed(() => {
  const q = serverSearch.value.trim().toLowerCase()
  if (!q) return serverReports.value
  return serverReports.value.filter(r =>
    (r.serial_number || '').toLowerCase().includes(q) ||
    (r.client_name || '').toLowerCase().includes(q) ||
    (r.operator_name || '').toLowerCase().includes(q) ||
    (r.type_materiel || '').toLowerCase().includes(q)
  )
})

const countEnCours = computed(() => store.draftsList.filter(d => !isSent(d)).length)
const countEnvoye = computed(() => store.draftsList.filter(d => isSent(d)).length)
</script>

<template>
  <div class="drafts-container">
    <!-- Bascule Brouillons Locaux / Archives Serveur -->
    <div class="source-tabs">
      <button
        type="button"
        :class="{ active: activeSource === 'local' }"
        @click="activeSource = 'local'"
      >
        📱 Brouillons sur cet appareil ({{ store.draftsList.length }})
      </button>
      <button
        type="button"
        :class="{ active: activeSource === 'server' }"
        @click="activeSource = 'server'; loadServerReports()"
      >
        ☁️ Rapports archivés ({{ serverReports.length }})
      </button>
    </div>

    <!-- VUE 1 : BROUILLONS LOCAUX -->
    <div v-if="activeSource === 'local'">
      <div class="drafts-header">
        <h2 style="font-size: 1.15rem; font-weight: 600; margin: 0;">
          Mes brouillons locaux
        </h2>

        <div v-if="store.draftsList.length > 0" class="filter-wrapper">
          <select v-model="filterStatus" class="filter-select">
            <option value="all">Tous ({{ store.draftsList.length }})</option>
            <option value="en_cours">🟡 En cours / En attente ({{ countEnCours }})</option>
            <option value="envoye">🟢 Envoyés ({{ countEnvoye }})</option>
          </select>
        </div>
      </div>

      <div v-if="store.draftsList.length === 0" class="empty-box">
        Aucun brouillon sauvegardé sur cet appareil.
      </div>

      <div v-else-if="filteredDrafts.length === 0" class="empty-box">
        Aucun rapport ne correspond à ce filtre.
      </div>

      <div v-else class="draft-list">
        <div
          v-for="draft in filteredDrafts"
          :key="draft.id"
          class="draft-card"
          :class="isSent(draft) ? 'card-envoye' : 'card-en_cours'"
          @click="selectDraft(draft.id)"
        >
          <div class="draft-info">
            <h3>{{ draft.title || 'Rapport sans titre' }}</h3>
            <p>Dernière modif : {{ formatDate(draft.updatedAt) }}</p>
            <div class="draft-badges">
              <p style="margin: 0;">Mode : <span class="badge">{{ draft.mode }}</span></p>
              <span
                v-if="isQueued(draft)"
                class="badge status-badge status-queued"
              >
                📶 En attente réseau
              </span>
              <span
                v-else
                class="badge status-badge"
                :class="isSent(draft) ? 'status-envoye' : 'status-en-cours'"
              >
                {{ isSent(draft) ? '● Archivé & Envoyé' : '● En cours' }}
              </span>
            </div>

            <div style="margin-top: 0.6rem; display: flex; gap: 0.5rem; flex-wrap: wrap;">
              <button
                v-if="!isSent(draft)"
                type="button"
                class="action-item-btn mark-done"
                @click.stop="markCompleted(draft.id)"
              >
                ✅ Marquer terminé
              </button>
              <button
                v-else
                type="button"
                class="action-item-btn reopen"
                @click.stop="reopenDraft(draft.id)"
              >
                ↩️ Remettre en cours
              </button>
              <a
                v-if="draft.archivedReportUid"
                :href="getArchivedPdfUrl(draft.archivedReportUid)"
                target="_blank"
                rel="noopener"
                class="action-item-btn pdf-btn"
                @click.stop
              >
                📥 Voir PDF archivé
              </a>
            </div>
          </div>
          <button class="delete-btn" @click.stop="deleteDraft(draft.id)" title="Supprimer ce brouillon local">🗑️</button>
        </div>
      </div>
    </div>

    <!-- VUE 2 : ARCHIVES CENTRALISÉES SUR LE SERVEUR (TRAÇABILITÉ POINT 3) -->
    <div v-else>
      <div class="drafts-header">
        <input
          type="text"
          v-model="serverSearch"
          placeholder="Rechercher par N° de série, patient/usager, opérateur..."
          style="flex: 1;"
        />
      </div>

      <div v-if="isLoadingServer && serverReports.length === 0" class="empty-box">
        Chargement de l'historique serveur...
      </div>

      <div v-else-if="filteredServerReports.length === 0" class="empty-box">
        Aucun rapport archivé trouvé sur le serveur.
      </div>

      <div v-else class="draft-list">
        <div
          v-for="rep in filteredServerReports"
          :key="rep.report_uid"
          class="draft-card card-envoye"
          style="cursor: default;"
        >
          <div class="draft-info">
            <h3>
              SN : {{ rep.serial_number || 'Non renseigné' }}
              <span v-if="rep.type_materiel" style="font-weight: 400; color: var(--text-muted);">
                — {{ rep.type_materiel }}
              </span>
            </h3>
            <p>
              📅 {{ formatDate(rep.created_at) }} • 👤 <strong>{{ rep.operator_name }}</strong>
              <span v-if="rep.client_name"> • Usager : {{ rep.client_name }}</span>
            </p>
            <div class="draft-badges">
              <span class="badge">{{ rep.mode }}</span>
              <span v-if="rep.has_anomaly" class="badge status-badge status-anomaly">⚠️ Anomalie signalée</span>
              <span class="badge status-badge" :class="rep.email_sent ? 'status-envoye' : 'status-en-cours'">
                {{ rep.email_sent ? '📧 Mail envoyé' : '💾 Archivé serveur' }}
              </span>
            </div>
          </div>

          <a
            v-if="rep.pdf_filename"
            :href="getArchivedPdfUrl(rep.report_uid)"
            target="_blank"
            rel="noopener"
            class="action-btn primary"
            style="padding: 0.45rem 0.85rem; font-size: 0.82rem; text-decoration: none;"
          >
            📥 Ouvrir PDF
          </a>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.drafts-container { margin-top: 0.75rem; }
.source-tabs {
  display: flex;
  gap: 0.5rem;
  margin-bottom: 1rem;
}
.source-tabs button {
  flex: 1;
  font-weight: 600;
  font-size: 0.85rem;
}
.source-tabs button.active {
  background: var(--primary-color);
  color: white;
  border-color: var(--primary-color);
}
.drafts-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 1rem;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.empty-box {
  text-align: center;
  padding: 2rem;
  color: var(--text-muted);
  background: white;
  border-radius: var(--radius-md);
  border: 1px dashed var(--border-color);
}
.filter-select {
  padding: 0.35rem 0.6rem;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-color);
  background: white;
  font-size: 0.85rem;
}
.draft-list { display: flex; flex-direction: column; gap: 0.85rem; }
.draft-card {
  background: var(--card-bg);
  border: 1px solid var(--border-color);
  border-left: 5px solid #f59e0b;
  border-radius: var(--radius-md);
  padding: 1rem;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.75rem;
  box-shadow: var(--shadow-sm);
  cursor: pointer;
}
.draft-card.card-envoye { border-left-color: #10b981; }
.draft-info h3 {
  margin: 0 0 0.25rem 0;
  font-size: 1rem;
  font-weight: 600;
  color: var(--primary-color);
}
.draft-info p { margin: 0; font-size: 0.85rem; color: var(--text-muted); }
.draft-badges {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-top: 0.35rem;
}
.badge {
  background: var(--bg-color);
  border: 1px solid var(--border-color);
  padding: 0.15rem 0.45rem;
  border-radius: 4px;
  font-size: 0.75rem;
  text-transform: uppercase;
}
.status-badge { font-weight: 600; text-transform: none; }
.status-en-cours { background-color: #fef3c7; color: #92400e; border-color: #fde68a; }
.status-queued { background-color: #e0f2fe; color: #0369a1; border-color: #bae6fd; }
.status-envoye { background-color: #d1fae5; color: #065f46; border-color: #a7f3d0; }
.status-anomaly { background-color: #fee2e2; color: #991b1b; border-color: #fecaca; }

.action-item-btn {
  font-size: 0.8rem;
  padding: 0.35rem 0.65rem;
  border-radius: var(--radius-md);
  font-weight: 500;
  cursor: pointer;
  text-decoration: none;
}
.action-item-btn.mark-done { background-color: #ecfdf5; color: #065f46; border: 1px solid #a7f3d0; }
.action-item-btn.reopen { background-color: #f8fafc; color: var(--text-muted); border: 1px solid var(--border-color); }
.action-item-btn.pdf-btn { background-color: #e0f2fe; color: #0369a1; border: 1px solid #bae6fd; }
.delete-btn {
  background: transparent;
  border: none;
  font-size: 1.25rem;
  padding: 0.5rem;
  color: var(--danger);
}
</style>
