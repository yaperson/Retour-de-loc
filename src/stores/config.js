import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import localforage from 'localforage'
import { defaultBusinessProfile } from '../config/defaultProfile'
import { fetchBusinessConfig } from '../utils/api'

const CONFIG_CACHE_KEY = 'business_profile_cache_v1'

export const useConfigStore = defineStore('config', () => {
  const profile = ref(defaultBusinessProfile)
  const isLoaded = ref(false)

  const appName = computed(() => profile.value.appName || 'Contrôle Matériel')
  const categories = computed(() => profile.value.categories || defaultBusinessProfile.categories)
  const chargeIntervals = computed(() => profile.value.chargeIntervals || defaultBusinessProfile.chargeIntervals)
  const equipmentTypes = computed(() => profile.value.equipmentTypes || defaultBusinessProfile.equipmentTypes)
  const batteryEquipmentTypes = computed(() =>
    equipmentTypes.value.filter(t => t.hasBattery !== false)
  )
  const elementChoices = computed(() => profile.value.elementChoices || defaultBusinessProfile.elementChoices)
  const inspectionModes = computed(() => profile.value.inspectionModes || defaultBusinessProfile.inspectionModes)
  const questionSets = computed(() => profile.value.questionSets || defaultBusinessProfile.questionSets)

  function getEquipmentType(typeId) {
    return equipmentTypes.value.find(t => t.id === typeId) || null
  }

  function getEquipmentLabel(typeId, withIcon = true) {
    const found = getEquipmentType(typeId)
    if (!found) return typeId ? (withIcon ? `🔋 ${typeId}` : typeId) : 'Non spécifié'
    return withIcon ? `${found.icon || '📦'} ${found.label}` : found.label
  }

  function getElementsForType(typeId) {
    const found = getEquipmentType(typeId)
    return found?.elements || []
  }

  function getModeConfig(modeId) {
    return inspectionModes.value.find(m => m.id === modeId) || null
  }

  async function initConfig() {
    // 1. Lecture instantanée du cache local si disponible
    try {
      const cached = await localforage.getItem(CONFIG_CACHE_KEY)
      if (cached && cached.equipmentTypes) {
        profile.value = cached
      }
    } catch {}

    isLoaded.value = true

    // 2. Rafraîchissement silencieux depuis le serveur en arrière-plan
    try {
      const remote = await fetchBusinessConfig()
      if (remote && remote.equipmentTypes) {
        profile.value = remote
        await localforage.setItem(CONFIG_CACHE_KEY, JSON.parse(JSON.stringify(remote)))
        if (remote.appName) {
          document.title = remote.appName
        }
      }
    } catch {
      // Hors-ligne : on garde le profil en cache / embarqué sans erreur
    }
  }

  return {
    profile,
    isLoaded,
    appName,
    categories,
    chargeIntervals,
    equipmentTypes,
    batteryEquipmentTypes,
    elementChoices,
    inspectionModes,
    questionSets,
    getEquipmentType,
    getEquipmentLabel,
    getElementsForType,
    getModeConfig,
    initConfig
  }
})
