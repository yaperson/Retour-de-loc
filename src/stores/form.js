import { defineStore } from 'pinia'
import { ref, watch, computed } from 'vue'
import localforage from 'localforage'
import { useConfigStore } from './config'

export const useFormStore = defineStore('form', () => {
  const configStore = useConfigStore()

  const currentDraftId = ref(Date.now().toString())
  const draftsList = ref([])

  // Questions et éléments pilotés dynamiquement par le profil métier JSON
  const generalQuestions = computed(() => configStore.questionSets?.general?.questions || [])
  const savQuestions = computed(() => configStore.questionSets?.savReception?.questions || [])
  const currentEtatElements = computed(() => configStore.getElementsForType(typeMateriel.value))

  // Statut du rapport : 'en_cours' | 'a_synchroniser' | 'envoye'
  const status = ref('en_cours')
  const archivedReportUid = ref(null)

  // Produit
  const serialNumber = ref('')
  const typeMateriel = ref('')

  // Informations Client dynamiques / standardisées
  const clientName = ref('')
  const clientAddress = ref('')
  const clientNameSav = ref('')
  const latestPositioningAcquisition = ref('')
  const customClientFields = ref({})
  const signatureData = ref(null)

  // Photos (déjà compressées avant assignation)
  const photoEnsemble = ref(null)
  const photoEtiquette = ref(null)
  const photoDetails = ref(null)

  // Réponses
  const generalAnswers = ref({})
  const savAnswers = ref({})
  const etatAnswers = ref({})
  const notes = ref('')

  const currentMode = ref('standard')

  // Construit un snapshot immuable des couples (question, réponse) au moment de la validation
  const buildStructuredPayload = () => {
    const savItems = Object.entries(savAnswers.value).map(([k, v]) => ({
      question: savQuestions.value[Number(k)] || `Question ${Number(k) + 1}`,
      answer: v
    }))
    const etatItems = Object.entries(etatAnswers.value).map(([k, v]) => ({
      element: currentEtatElements.value[Number(k)] || `Élément ${Number(k) + 1}`,
      status: v
    }))
    const generalItems = Object.entries(generalAnswers.value).map(([k, v]) => ({
      question: generalQuestions.value[Number(k)] || `Question ${Number(k) + 1}`,
      answer: v
    }))

    return {
      profileId: configStore.profile?.profileId || 'default',
      mode: currentMode.value,
      serialNumber: serialNumber.value,
      typeMateriel: typeMateriel.value,
      typeMaterielLabel: configStore.getEquipmentLabel(typeMateriel.value, false),
      clientName: currentMode.value === 'sav' ? clientNameSav.value : clientName.value,
      clientAddress: clientAddress.value,
      latestPositioningAcquisition: latestPositioningAcquisition.value,
      customClientFields: customClientFields.value,
      savAnswers: savAnswers.value,
      etatAnswers: etatAnswers.value,
      generalAnswers: generalAnswers.value,
      snapshot: {
        savReception: savItems,
        elements: etatItems,
        general: generalItems
      },
      notes: notes.value
    }
  }

  const fetchDraftsList = async () => {
    const list = await localforage.getItem('drafts_list')
    draftsList.value = Array.isArray(list) ? list : []
  }

  const saveCurrentDraft = async () => {
    if (!currentDraftId.value) {
      currentDraftId.value = Date.now().toString()
    }

    const draftData = JSON.parse(JSON.stringify({
      id: currentDraftId.value,
      updatedAt: new Date().toISOString(),
      currentMode: currentMode.value,
      status: status.value || 'en_cours',
      archivedReportUid: archivedReportUid.value || null,
      clientName: clientName.value,
      clientAddress: clientAddress.value,
      clientNameSav: clientNameSav.value,
      latestPositioningAcquisition: latestPositioningAcquisition.value,
      customClientFields: customClientFields.value,
      serialNumber: serialNumber.value,
      typeMateriel: typeMateriel.value,
      signatureData: signatureData.value,
      photoEnsemble: photoEnsemble.value,
      photoEtiquette: photoEtiquette.value,
      photoDetails: photoDetails.value,
      generalAnswers: generalAnswers.value,
      savAnswers: savAnswers.value,
      etatAnswers: etatAnswers.value,
      notes: notes.value
    }))

    await localforage.setItem(`draft_${currentDraftId.value}`, draftData)

    await fetchDraftsList()
    const index = draftsList.value.findIndex(d => d.id === currentDraftId.value)

    let title = 'Nouveau rapport'
    if (currentMode.value === 'sav') {
      const name = (clientNameSav.value || '').trim()
      const sn = (serialNumber.value || '').trim()
      if (name && sn) title = `${name} - SN: ${sn}`
      else if (name) title = name
      else if (sn) title = `SN: ${sn}`
      else title = 'SAV sans nom'
    } else {
      const sn = (serialNumber.value || '').trim()
      const typeLabel = typeMateriel.value ? configStore.getEquipmentLabel(typeMateriel.value, false) : ''
      if (sn && typeLabel) title = `SN: ${sn} - ${typeLabel}`
      else if (sn) title = `SN: ${sn}`
      else if (typeLabel) title = typeLabel
      else title = 'Rapport sans titre'
    }

    const meta = {
      id: currentDraftId.value,
      title,
      updatedAt: draftData.updatedAt,
      mode: currentMode.value,
      status: status.value || 'en_cours',
      archivedReportUid: archivedReportUid.value || null,
      serialNumber: (serialNumber.value || '').trim()
    }

    if (index >= 0) {
      draftsList.value[index] = meta
    } else {
      draftsList.value.push(meta)
    }

    await localforage.setItem('drafts_list', JSON.parse(JSON.stringify(draftsList.value)))
  }

  const updateDraftStatus = async (id, newStatus, reportUid = null) => {
    if (currentDraftId.value === id) {
      status.value = newStatus
      if (reportUid) archivedReportUid.value = reportUid
      await saveCurrentDraft()
      return
    }

    const draft = await localforage.getItem(`draft_${id}`)
    if (draft) {
      draft.status = newStatus
      if (reportUid) draft.archivedReportUid = reportUid
      draft.updatedAt = new Date().toISOString()
      await localforage.setItem(`draft_${id}`, draft)
    }

    await fetchDraftsList()
    const idx = draftsList.value.findIndex(d => d.id === id)
    if (idx >= 0) {
      draftsList.value[idx].status = newStatus
      if (reportUid) draftsList.value[idx].archivedReportUid = reportUid
      draftsList.value[idx].updatedAt = new Date().toISOString()
      await localforage.setItem('drafts_list', JSON.parse(JSON.stringify(draftsList.value)))
    }
  }

  const loadDraft = async (id) => {
    const draft = await localforage.getItem(`draft_${id}`)
    if (draft) {
      currentDraftId.value = draft.id
      currentMode.value = draft.currentMode || 'standard'
      status.value = draft.status || 'en_cours'
      archivedReportUid.value = draft.archivedReportUid || null
      clientName.value = draft.clientName || ''
      clientAddress.value = draft.clientAddress || ''
      clientNameSav.value = draft.clientNameSav || ''
      latestPositioningAcquisition.value = draft.latestPositioningAcquisition || ''
      customClientFields.value = draft.customClientFields || {}
      serialNumber.value = draft.serialNumber || ''
      typeMateriel.value = draft.typeMateriel || ''
      signatureData.value = draft.signatureData || null
      photoEnsemble.value = draft.photoEnsemble || null
      photoEtiquette.value = draft.photoEtiquette || null
      photoDetails.value = draft.photoDetails || null
      generalAnswers.value = draft.generalAnswers || {}
      savAnswers.value = draft.savAnswers || {}
      etatAnswers.value = draft.etatAnswers || {}
      notes.value = draft.notes || ''
    }
  }

  const deleteDraft = async (id) => {
    await localforage.removeItem(`draft_${id}`)
    await fetchDraftsList()
    draftsList.value = draftsList.value.filter(d => d.id !== id)
    await localforage.setItem('drafts_list', JSON.parse(JSON.stringify(draftsList.value)))

    if (currentDraftId.value === id) {
      await startNewDraft()
    }
  }

  const startNewDraft = async () => {
    currentDraftId.value = Date.now().toString()
    if (currentMode.value === 'charge') {
      currentMode.value = 'standard'
    }
    status.value = 'en_cours'
    archivedReportUid.value = null
    clientName.value = ''
    clientAddress.value = ''
    clientNameSav.value = ''
    latestPositioningAcquisition.value = ''
    customClientFields.value = {}
    serialNumber.value = ''
    typeMateriel.value = ''
    signatureData.value = null
    photoEnsemble.value = null
    photoEtiquette.value = null
    photoDetails.value = null
    generalAnswers.value = {}
    savAnswers.value = {}
    etatAnswers.value = {}
    notes.value = ''
  }

  let timeout
  watch(
    [clientName, clientAddress, clientNameSav, serialNumber, typeMateriel, notes, generalAnswers, savAnswers, etatAnswers, status],
    () => {
      if (currentMode.value === 'charge') return
      clearTimeout(timeout)
      timeout = setTimeout(() => { saveCurrentDraft() }, 1200)
    },
    { deep: true }
  )

  return {
    currentDraftId, draftsList, currentMode, status, archivedReportUid,
    clientName, clientAddress, clientNameSav, latestPositioningAcquisition, customClientFields,
    serialNumber, typeMateriel, signatureData,
    photoEnsemble, photoEtiquette, photoDetails,
    generalAnswers, savAnswers, etatAnswers, notes,
    generalQuestions, savQuestions, currentEtatElements,
    buildStructuredPayload,
    fetchDraftsList, saveCurrentDraft, loadDraft, deleteDraft, startNewDraft, updateDraftStatus
  }
})
