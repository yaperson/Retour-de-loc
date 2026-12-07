<script setup>
import { ref, computed, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode'

const props = defineProps({
  modelValue: String,
  qrMode: { type: Boolean, default: false },
  autoStartLive: { type: Boolean, default: false }
})

const emit = defineEmits(['update:modelValue', 'scanned'])

const scannerDivId = `reader-${Math.random().toString(36).slice(2, 9)}`
const nativeInputRef = ref(null)

// États d'analyse photo
const isAnalyzing = ref(false)
const photoPreviewUrl = ref(null)
const lastDetectedCode = ref('')
const errorMessage = ref('')
const successMessage = ref('')

// Mode scan vidéo direct
const showLiveScanner = ref(false)
const isLiveScanning = ref(false)
let liveHtml5QrCode = null

// Formats ciblés : en mode QR Code, on cible exclusivement QR_CODE (beaucoup plus rapide et fiable sur écran PC !)
const activeFormats = computed(() => {
  if (props.qrMode) {
    return [Html5QrcodeSupportedFormats.QR_CODE]
  }
  return [
    Html5QrcodeSupportedFormats.CODE_128,
    Html5QrcodeSupportedFormats.CODE_39,
    Html5QrcodeSupportedFormats.EAN_13,
    Html5QrcodeSupportedFormats.EAN_8,
    Html5QrcodeSupportedFormats.UPC_A,
    Html5QrcodeSupportedFormats.UPC_E,
    Html5QrcodeSupportedFormats.ITF,
    Html5QrcodeSupportedFormats.CODABAR,
    Html5QrcodeSupportedFormats.QR_CODE,
    Html5QrcodeSupportedFormats.DATA_MATRIX
  ]
})

const nativeDetectorFormats = computed(() => {
  if (props.qrMode) {
    return ['qr_code']
  }
  return ['code_128', 'code_39', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'itf', 'qr_code', 'data_matrix']
})

const playBeep = () => {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.type = 'sine'
    osc.frequency.setValueAtTime(980, ctx.currentTime)
    gain.gain.setValueAtTime(0.15, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.15)
    osc.start()
    osc.stop(ctx.currentTime + 0.15)
  } catch {}
}

const vibrateSuccess = () => {
  try {
    if ('vibrate' in navigator) {
      navigator.vibrate([100, 50, 100])
    }
  } catch {}
}

// ==========================================
// 1. DÉCLENCHEMENT DE L'APPAREIL PHOTO NATIF
// ==========================================
const openNativeCamera = async () => {
  if (isLiveScanning.value) {
    await stopLiveScan()
  }
  errorMessage.value = ''
  successMessage.value = ''
  if (nativeInputRef.value) {
    nativeInputRef.value.click()
  }
}

const createOptimizedCanvasBlob = async (file, options = {}) => {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      URL.revokeObjectURL(url)
      try {
        const {
          cropCenter = false,
          squareCrop = false,
          maxDim = 1400,
          enhanceContrast = false,
          softBlur = false
        } = options

        let srcX = 0, srcY = 0, srcW = img.width, srcH = img.height

        if (squareCrop) {
          // Recadrage carré idéal pour un QR Code sans couper le haut ni le bas !
          const side = Math.floor(Math.min(img.width, img.height) * 0.85)
          srcW = side
          srcH = side
          srcX = Math.floor((img.width - side) / 2)
          srcY = Math.floor((img.height - side) / 2)
        } else if (cropCenter) {
          srcW = Math.floor(img.width * 0.78)
          srcH = Math.floor(img.height * 0.65)
          srcX = Math.floor((img.width - srcW) / 2)
          srcY = Math.floor((img.height - srcH) / 2)
        }

        let targetW = srcW
        let targetH = srcH
        if (targetW > maxDim || targetH > maxDim) {
          if (targetW >= targetH) {
            targetH = Math.round((targetH / targetW) * maxDim)
            targetW = maxDim
          } else {
            targetW = Math.round((targetW / targetH) * maxDim)
            targetH = maxDim
          }
        }

        const canvas = document.createElement('canvas')
        canvas.width = targetW
        canvas.height = targetH
        const ctx = canvas.getContext('2d')

        const filters = []
        if (softBlur) filters.push('blur(0.6px)') // Élimine l'effet moiré des pixels d'écran PC !
        if (enhanceContrast) filters.push('contrast(1.25)')
        if (filters.length > 0) ctx.filter = filters.join(' ')

        ctx.drawImage(img, srcX, srcY, srcW, srcH, 0, 0, targetW, targetH)

        canvas.toBlob((blob) => {
          if (blob) resolve(blob)
          else reject(new Error('Erreur génération blob'))
        }, 'image/jpeg', 0.92)
      } catch (e) {
        reject(e)
      }
    }
    img.onerror = (e) => {
      URL.revokeObjectURL(url)
      reject(e)
    }
    img.src = url
  })
}

const tryDecodeSingleFile = async (targetFile) => {
  if ('BarcodeDetector' in window) {
    try {
      const detector = new window.BarcodeDetector({ formats: nativeDetectorFormats.value })
      const bitmap = await createImageBitmap(targetFile)
      const results = await detector.detect(bitmap)
      if (results && results.length > 0 && results[0].rawValue) {
        return results[0].rawValue
      }
    } catch {}
  }

  try {
    const qrEngine = new Html5Qrcode(scannerDivId, {
      formatsToSupport: activeFormats.value,
      useBarCodeDetectorIfSupported: true,
      verbose: false
    })
    const res = await qrEngine.scanFile(targetFile, false)
    qrEngine.clear()
    if (res) return res
  } catch {}

  return null
}

const decodeBarcodeFromImage = async (file) => {
  // Passe 1 : Image complète redimensionnée proprement (évite l'échec sur photos 48MP)
  try {
    const normBlob = await createOptimizedCanvasBlob(file, { maxDim: 1400 })
    const normFile = new File([normBlob], 'norm.jpg', { type: 'image/jpeg' })
    const r1 = await tryDecodeSingleFile(normFile)
    if (r1) return r1
  } catch {}

  // Passe 2 : Image brute originale
  const r2 = await tryDecodeSingleFile(file)
  if (r2) return r2

  // Passe 3 : Recadrage (carré si QR Code, rectangulaire large sinon) + anti-moiré écran
  try {
    const croppedBlob = await createOptimizedCanvasBlob(file, {
      squareCrop: props.qrMode,
      cropCenter: !props.qrMode,
      maxDim: props.qrMode ? 900 : 1500,
      softBlur: props.qrMode
    })
    const croppedFile = new File([croppedBlob], 'cropped.jpg', { type: 'image/jpeg' })
    const r3 = await tryDecodeSingleFile(croppedFile)
    if (r3) return r3
  } catch {}

  // Passe 4 : Contraste renforcé
  try {
    const contrastBlob = await createOptimizedCanvasBlob(file, {
      squareCrop: props.qrMode,
      cropCenter: !props.qrMode,
      maxDim: 1200,
      enhanceContrast: true
    })
    const contrastFile = new File([contrastBlob], 'contrast.jpg', { type: 'image/jpeg' })
    const r4 = await tryDecodeSingleFile(contrastFile)
    if (r4) return r4
  } catch {}

  throw new Error(props.qrMode ? 'QR Code non reconnu sur cette photo.' : 'Aucun code-barres lisible trouvé sur cette photo.')
}

const onPhotoCaptured = async (event) => {
  const file = event.target.files?.[0]
  if (!file) return

  isAnalyzing.value = true
  errorMessage.value = ''
  successMessage.value = ''

  try {
    if (photoPreviewUrl.value) {
      URL.revokeObjectURL(photoPreviewUrl.value)
    }
    photoPreviewUrl.value = URL.createObjectURL(file)

    const code = await decodeBarcodeFromImage(file)
    if (code) {
      playBeep()
      vibrateSuccess()
      lastDetectedCode.value = code
      successMessage.value = props.qrMode ? 'QR Code reconnu !' : `Code détecté : ${code}`
      emit('update:modelValue', code)
      emit('scanned', code)
    }
  } catch (err) {
    console.warn('Erreur analyse photo:', err)
    errorMessage.value = props.qrMode
      ? "QR Code non détecté sur la photo (reflet d'écran). Utilisez le scanner vidéo en direct ci-dessous ou saisissez le code court."
      : "Aucun code détecté. Prenez la photo d'un peu plus près en tapotant l'écran pour faire la mise au point."
  } finally {
    isAnalyzing.value = false
    if (event.target) event.target.value = ''
  }
}

// ==========================================
// 2. SCAN VIDÉO EN DIRECT (IDÉAL POUR QR CODE SUR ÉCRAN !)
// ==========================================
const toggleLiveScan = async () => {
  if (isLiveScanning.value) {
    await stopLiveScan()
  } else {
    showLiveScanner.value = true
    await startLiveScan()
  }
}

const startLiveScan = async () => {
  if (isLiveScanning.value) return
  showLiveScanner.value = true
  isLiveScanning.value = true
  errorMessage.value = ''
  successMessage.value = ''
  await nextTick()

  liveHtml5QrCode = new Html5Qrcode(scannerDivId, {
    formatsToSupport: activeFormats.value,
    useBarCodeDetectorIfSupported: true,
    verbose: false
  })

  try {
    await liveHtml5QrCode.start(
      { facingMode: 'environment' },
      {
        fps: 15,
        qrbox: (viewfinderWidth, viewfinderHeight) => {
          if (props.qrMode) {
            // Zone de visée CARRÉE pour ne jamais tronquer le haut/bas d'un QR Code !
            const side = Math.floor(Math.max(180, Math.min(viewfinderWidth, viewfinderHeight) * 0.76))
            return { width: side, height: side }
          }
          // Zone polyvalente acceptant à la fois codes-barres 1D et QR étiquettes
          return {
            width: Math.floor(Math.min(viewfinderWidth * 0.88, 320)),
            height: Math.floor(Math.max(160, Math.min(viewfinderHeight * 0.68, 230)))
          }
        },
        videoConstraints: {
          facingMode: 'environment',
          width: { min: 640, ideal: 1280 },
          height: { min: 480, ideal: 720 }
        }
      },
      (decodedText) => {
        playBeep()
        vibrateSuccess()
        lastDetectedCode.value = decodedText
        successMessage.value = props.qrMode ? 'QR Code validé !' : `Code détecté : ${decodedText}`
        emit('update:modelValue', decodedText)
        emit('scanned', decodedText)
        stopLiveScan()
      },
      () => {}
    )
  } catch (err) {
    console.warn('Accès flux vidéo direct refusé ou indisponible :', err)
    await stopLiveScan()
    if (props.qrMode) {
      errorMessage.value = "Caméra en direct non autorisée par le navigateur : utilisez le bouton « Prendre en photo le QR Code » ou saisissez le code court."
    } else {
      errorMessage.value = "Impossible d'accéder au flux vidéo en direct. Utilisez le bouton photo ci-dessus."
    }
  }
}

const stopLiveScan = async () => {
  if (liveHtml5QrCode) {
    try {
      if (liveHtml5QrCode.isScanning) {
        await liveHtml5QrCode.stop()
      }
      liveHtml5QrCode.clear()
    } catch {}
    liveHtml5QrCode = null
  }
  isLiveScanning.value = false
  showLiveScanner.value = false
}

onMounted(() => {
  if (props.autoStartLive) {
    startLiveScan()
  }
})

onBeforeUnmount(() => {
  if (photoPreviewUrl.value) {
    URL.revokeObjectURL(photoPreviewUrl.value)
  }
  stopLiveScan()
})
</script>

<template>
  <div class="scanner-container">
    <input
      ref="nativeInputRef"
      type="file"
      accept="image/*"
      capture="environment"
      class="hidden-file-input"
      @change="onPhotoCaptured"
    />

    <!-- En mode QR Code : le flux vidéo carré en direct est mis en avant en premier -->
    <template v-if="qrMode">
      <button
        v-if="!isLiveScanning"
        type="button"
        class="native-photo-btn"
        @click="toggleLiveScan"
      >
        <span class="btn-icon">📹</span>
        <div class="btn-content">
          <span class="btn-title">Scanner le QR Code en direct</span>
          <span class="btn-sub">Visée carrée instantanée (idéal sur écran d'ordinateur)</span>
        </div>
      </button>

      <div
        :id="scannerDivId"
        class="scanner-viewport"
        :style="{ display: showLiveScanner && isLiveScanning ? 'block' : 'none' }"
      ></div>

      <div class="secondary-option" style="display: flex; justify-content: center; gap: 0.75rem; flex-wrap: wrap;">
        <button
          v-if="isLiveScanning"
          type="button"
          class="text-link-btn"
          @click="stopLiveScan"
        >
          ✖️ Fermer la caméra
        </button>
        <button
          type="button"
          class="text-link-btn"
          :disabled="isAnalyzing"
          @click="openNativeCamera"
        >
          📷 Ou prendre en photo le QR Code
        </button>
      </div>
    </template>

    <!-- En mode Code-barres matériel classique : l'appareil photo haute définition reste le bouton principal -->
    <template v-else>
      <button
        type="button"
        class="native-photo-btn"
        :disabled="isAnalyzing"
        @click="openNativeCamera"
      >
        <span class="btn-icon">📷</span>
        <div class="btn-content">
          <span class="btn-title">Prendre en photo le code-barres</span>
          <span class="btn-sub">Ouvre l'appareil photo avec autofocus et zoom natifs</span>
        </div>
      </button>

      <div
        :id="scannerDivId"
        class="scanner-viewport"
        :style="{ display: showLiveScanner && isLiveScanning ? 'block' : 'none' }"
      ></div>

      <div class="secondary-option">
        <button
          type="button"
          class="text-link-btn"
          @click="toggleLiveScan"
        >
          {{ isLiveScanning ? '✖️ Fermer le scanner vidéo en direct' : '📹 Ou utiliser le scanner vidéo en direct' }}
        </button>
      </div>
    </template>

    <!-- Indicateur d'analyse photo -->
    <div v-if="isAnalyzing" class="status-card analyzing">
      <div class="spinner"></div>
      <div class="status-text">
        <strong>Analyse en cours...</strong>
        <span>Décodage optique haute précision</span>
      </div>
    </div>

    <!-- Succès -->
    <div v-if="successMessage && !isAnalyzing" class="status-card success">
      <span class="status-icon">✅</span>
      <div class="status-text">
        <strong>{{ successMessage }}</strong>
      </div>
    </div>

    <!-- Erreur -->
    <div v-if="errorMessage && !isAnalyzing" class="status-card error">
      <span class="status-icon">⚠️</span>
      <div class="status-text">
        <strong>Lecture non aboutie</strong>
        <span>{{ errorMessage }}</span>
        <button type="button" class="retry-btn" @click="qrMode ? toggleLiveScan() : openNativeCamera()">
          🔄 Réessayer
        </button>
      </div>
    </div>

    <div v-if="photoPreviewUrl && !isLiveScanning" class="photo-preview-wrapper">
      <img :src="photoPreviewUrl" alt="Aperçu capture" class="photo-preview-img" />
    </div>
  </div>
</template>

<style scoped>
.scanner-container {
  width: 100%;
  margin-bottom: 0.5rem;
}
.hidden-file-input { display: none; }

.native-photo-btn {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 0.85rem;
  padding: 0.85rem 1.1rem;
  background: linear-gradient(135deg, #0284c7 0%, #0369a1 100%);
  color: #ffffff;
  border: 1px solid #0284c7;
  border-radius: var(--radius-md, 8px);
  cursor: pointer;
  box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1);
  transition: all 0.2s ease;
  text-align: left;
}
.native-photo-btn:hover {
  background: linear-gradient(135deg, #0369a1 0%, #075985 100%);
}
.native-photo-btn:disabled { opacity: 0.65; cursor: not-allowed; }
.btn-icon { font-size: 1.75rem; line-height: 1; flex-shrink: 0; }
.btn-content { display: flex; flex-direction: column; }
.btn-title { font-size: 1rem; font-weight: 700; line-height: 1.25; }
.btn-sub { font-size: 0.75rem; color: #e0f2fe; margin-top: 0.15rem; }

.status-card {
  display: flex;
  align-items: flex-start;
  gap: 0.75rem;
  padding: 0.75rem 1rem;
  border-radius: var(--radius-md, 8px);
  margin-top: 0.75rem;
  font-size: 0.85rem;
}
.status-card.analyzing { background-color: #f0f9ff; border: 1px solid #bae6fd; color: #0369a1; }
.status-card.success { background-color: #f0fdf4; border: 1px solid #bbf7d0; color: #166534; }
.status-card.error { background-color: #fef2f2; border: 1px solid #fecaca; color: #991b1b; }
.status-icon { font-size: 1.3rem; line-height: 1; }
.status-text { display: flex; flex-direction: column; gap: 0.2rem; flex: 1; }

.retry-btn {
  margin-top: 0.4rem;
  align-self: flex-start;
  background: #ef4444;
  color: white;
  border: none;
  padding: 0.35rem 0.75rem;
  border-radius: 6px;
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
}
.spinner {
  width: 1.25rem;
  height: 1.25rem;
  border: 2.5px solid #bae6fd;
  border-top-color: #0284c7;
  border-radius: 50%;
  animation: spin 0.7s linear infinite;
  flex-shrink: 0;
}
@keyframes spin { to { transform: rotate(360deg); } }

.photo-preview-wrapper {
  margin-top: 0.75rem;
  border-radius: var(--radius-md, 8px);
  overflow: hidden;
  max-height: 140px;
  background: #000;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid #e2e8f0;
}
.photo-preview-img { width: 100%; height: 140px; object-fit: cover; opacity: 0.85; }

.scanner-viewport {
  width: 100%;
  margin-top: 0.5rem;
  border-radius: var(--radius-md, 8px);
  overflow: hidden;
  background: #000000;
}
:deep(video) {
  width: 100% !important;
  height: auto !important;
  display: block;
}
.secondary-option { text-align: center; margin-top: 0.6rem; }
.text-link-btn {
  background: none;
  border: none;
  color: var(--text-muted, #64748b);
  font-size: 0.8rem;
  text-decoration: underline;
  cursor: pointer;
  padding: 0.3rem 0.5rem;
}
.text-link-btn:hover { color: var(--primary-color, #0ea5e9); }
</style>
