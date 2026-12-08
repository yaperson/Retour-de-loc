<script setup>
import { ref } from 'vue'
import BarcodeScanner from './BarcodeScanner.vue'
import { useAuthStore } from '../stores/auth'
import { subscribeUserToPush } from '../utils/pushService'

const emit = defineEmits(['close', 'enrolled'])
const authStore = useAuthStore()

const manualCode = ref('')
const isLoading = ref(false)
const errorMsg = ref('')
const successUser = ref(null)

const handleEnroll = async (codeOrUrl) => {
  if (!codeOrUrl || !String(codeOrUrl).trim()) {
    errorMsg.value = "Veuillez scanner le QR Code ou saisir votre code d'accès."
    return
  }
  isLoading.value = true
  errorMsg.value = ''
  try {
    const user = await authStore.enrollFromInput(codeOrUrl)
    successUser.value = user
    emit('enrolled', user)
  } catch (err) {
    errorMsg.value = err.message || "Code d'accès invalide ou révoqué."
  } finally {
    isLoading.value = false
  }
}

const enableAlertsAndClose = async () => {
  await subscribeUserToPush()
  emit('close')
}
</script>

<template>
  <div class="modal-backdrop" @click.self="emit('close')">
    <div class="modal-card card">
      <div class="modal-header">
        <h2>📱 Relier cet appareil à l'entreprise</h2>
        <button type="button" class="close-btn" @click="emit('close')">✖️</button>
      </div>

      <div v-if="successUser" class="enrolled-success">
        <div class="big-check">✅</div>
        <h3>Bienvenue, {{ successUser.name }} !</h3>
        <p>
          Cet appareil est maintenant relié de façon <strong>permanente</strong> à votre profil.
          Vous n'aurez plus jamais besoin de vous reconnecter.
        </p>
        <div v-if="authStore.lastAutoImport" class="auto-import-summary">
          <p v-if="authStore.lastAutoImport.productsTotal > 0" class="import-ok">
            📦 <strong>{{ authStore.lastAutoImport.productsTotal }} produit(s)</strong> synchronisés depuis votre Parc Kanbinou
            <span v-if="authStore.lastAutoImport.productsImported > 0">
              ({{ authStore.lastAutoImport.productsImported }} nouveau(x))
            </span> !
          </p>
          <p v-else-if="authStore.lastAutoImport.productsNote" class="import-note">
            ℹ️ {{ authStore.lastAutoImport.productsNote }}
          </p>
        </div>
        <div class="success-actions">
          <button type="button" class="action-btn primary" @click="enableAlertsAndClose">
            🔔 Activer mes alertes de charge & Continuer
          </button>
          <button type="button" class="action-btn" @click="emit('close')">
            Continuer
          </button>
        </div>
      </div>

      <div v-else>
        <p class="modal-subtitle">
          Scannez le <strong>QR Code d'appairage Kanbinou</strong> (menu Synchronisation → <em>Afficher le QR Code</em>) ou le QR Code fourni par votre responsable :
        </p>

        <!-- Mode QR carré dédié avec ouverture directe du flux caméra -->
        <BarcodeScanner
          :qr-mode="true"
          :auto-start-live="true"
          @scanned="handleEnroll"
        />

        <div class="code-row">
          <input
            type="text"
            v-model="manualCode"
            placeholder="Coller le lien Kanbinou ou code ACC-..."
            @keyup.enter="handleEnroll(manualCode)"
          />
          <button
            type="button"
            class="action-btn primary"
            :disabled="isLoading || !manualCode.trim()"
            @click="handleEnroll(manualCode)"
          >
            {{ isLoading ? 'Connexion...' : 'Valider' }}
          </button>
        </div>

        <p v-if="errorMsg" class="error-msg">{{ errorMsg }}</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.6);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem;
  z-index: 100;
}
.modal-card {
  width: 100%;
  max-width: 480px;
  max-height: 92vh;
  overflow-y: auto;
  margin-bottom: 0;
}
.modal-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 0.75rem;
}
.modal-header h2 { font-size: 1.15rem; margin: 0; }
.close-btn { border: none; background: transparent; font-size: 1rem; padding: 0.25rem 0.5rem; }
.modal-subtitle { font-size: 0.875rem; color: var(--text-muted); margin-bottom: 1rem; }
.code-row { display: flex; gap: 0.5rem; margin-top: 1.1rem; }
.code-row input { flex: 1; }
.error-msg { color: var(--danger); font-size: 0.85rem; margin-top: 0.75rem; font-weight: 500; }
.enrolled-success { text-align: center; padding: 1rem 0; }
.big-check { font-size: 2.5rem; margin-bottom: 0.5rem; }
.enrolled-success p { color: var(--text-muted); font-size: 0.9rem; margin: 0.5rem 0 1.25rem; }
.auto-import-summary { margin-bottom: 1rem; text-align: left; }
.auto-import-summary .import-ok {
  background: #dcfce7;
  color: #166534;
  border: 1px solid #86efac;
  padding: 0.6rem 0.8rem;
  border-radius: var(--radius-md);
  margin: 0;
  font-size: 0.85rem;
}
.auto-import-summary .import-note {
  background: #fef9c3;
  color: #854d0e;
  border: 1px solid #fde047;
  padding: 0.6rem 0.8rem;
  border-radius: var(--radius-md);
  margin: 0;
  font-size: 0.82rem;
}
.success-actions { display: flex; flex-direction: column; gap: 0.5rem; }
</style>
