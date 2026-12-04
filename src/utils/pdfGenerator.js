import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import localforage from 'localforage'
import { submitReportToServer } from './api'
import { useConfigStore } from '../stores/config'
import { useAuthStore } from '../stores/auth'

const OFFLINE_QUEUE_KEY = 'pending_reports_sync_queue_v1'

export const buildReportPdfDocument = (store, mode) => {
  const configStore = useConfigStore()
  const authStore = useAuthStore()

  const doc = new jsPDF()
  const dt = new Date()
  const dateStr = dt.toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' })
  const typeText = store.typeMateriel
    ? configStore.getEquipmentLabel(store.typeMateriel, false).toUpperCase()
    : 'NON SPÉCIFIÉ'
  const modeCfg = configStore.getModeConfig(mode)
  const modeLabel = (modeCfg?.label || mode || 'STANDARD').toUpperCase()
  const operatorName = authStore.operatorDisplayName

  doc.setFontSize(15)
  doc.setTextColor(14, 165, 233)
  doc.text(`Rapport de contrôle - ${typeText} [${store.serialNumber || 'N/A'}]`, 14, 18)

  doc.setFontSize(9.5)
  doc.setTextColor(100, 116, 139)
  doc.text(`Date : ${dateStr}  •  Mode : ${modeLabel}  •  Opérateur : ${operatorName}`, 14, 26)

  let yPos = 36

  if (mode === 'home') {
    doc.setFontSize(11)
    doc.setTextColor(30, 41, 59)
    doc.text('Informations client / patient', 14, yPos)
    yPos += 7
    doc.setFontSize(9.5)
    doc.text(`Nom : ${store.clientName || 'Non renseigné'}`, 14, yPos)
    yPos += 5.5
    doc.text(`Adresse : ${store.clientAddress || 'Non renseignée'}`, 14, yPos)
    yPos += 5.5
    doc.text(`Acquisition coussin/matelas : ${store.latestPositioningAcquisition || 'N/A'}`, 14, yPos)
    yPos += 10
  } else if (mode === 'sav') {
    doc.setFontSize(11)
    doc.setTextColor(30, 41, 59)
    doc.text(`Usager : ${store.clientNameSav || 'Non renseigné'}`, 14, yPos)
    yPos += 10
  }

  // 1. Questions à la réception (SAV)
  if (mode === 'sav' && Object.keys(store.savAnswers).length > 0) {
    const tableData = Object.entries(store.savAnswers).map(([k, v]) => {
      const index = parseInt(k, 10)
      const questionText = store.savQuestions?.[index] || `Question ${index + 1}`
      return [questionText, v]
    })
    autoTable(doc, {
      startY: yPos,
      head: [[configStore.questionSets?.savReception?.title || 'Question à la réception', 'Réponse']],
      body: tableData,
      theme: 'grid',
      headStyles: { fillColor: [14, 165, 233] },
      styles: { fontSize: 9 }
    })
    yPos = doc.lastAutoTable.finalY + 9
  }

  // 2. État des éléments
  if (Object.keys(store.etatAnswers).length > 0) {
    const tableData = Object.entries(store.etatAnswers).map(([k, v]) => {
      const index = parseInt(k, 10)
      const elementText = store.currentEtatElements?.[index] || `Élément ${index + 1}`
      return [elementText, v]
    })
    autoTable(doc, {
      startY: yPos,
      head: [['État des éléments', 'Statut']],
      body: tableData,
      theme: 'grid',
      headStyles: { fillColor: [245, 158, 11] },
      styles: { fontSize: 9 }
    })
    yPos = doc.lastAutoTable.finalY + 9
  }

  // 3. Questions générales
  if (Object.keys(store.generalAnswers).length > 0) {
    const tableData = Object.entries(store.generalAnswers).map(([k, v]) => {
      const index = parseInt(k, 10)
      const questionText = store.generalQuestions?.[index] || `Question ${index + 1}`
      return [questionText, v]
    })
    autoTable(doc, {
      startY: yPos,
      head: [['Contrôle Général', 'Réponse']],
      body: tableData,
      theme: 'grid',
      headStyles: { fillColor: [16, 185, 129] },
      styles: { fontSize: 9 }
    })
    yPos = doc.lastAutoTable.finalY + 9
  }

  // Notes
  if (store.notes) {
    if (yPos > 250) { doc.addPage(); yPos = 20 }
    doc.setFontSize(11)
    doc.setTextColor(30, 41, 59)
    doc.text('Notes / Observations', 14, yPos)
    yPos += 6
    doc.setFontSize(9.5)
    const splitNotes = doc.splitTextToSize(store.notes, 180)
    doc.text(splitNotes, 14, yPos)
    yPos += splitNotes.length * 5 + 8
  }

  // Photos compressées
  const addPhoto = (title, dataUrl) => {
    if (!dataUrl) return
    if (yPos > 215) { doc.addPage(); yPos = 20 }
    doc.setFontSize(10.5)
    doc.setTextColor(30, 41, 59)
    doc.text(title, 14, yPos)
    try {
      const fmt = dataUrl.startsWith('data:image/png') ? 'PNG' : 'JPEG'
      doc.addImage(dataUrl, fmt, 14, yPos + 3, 80, 60)
      yPos += 68
    } catch (e) {
      console.warn('Erreur ajout photo au PDF', e)
      doc.text("(Erreur d'intégration de l'image)", 14, yPos + 8)
      yPos += 16
    }
  }

  addPhoto('Photo Ensemble', store.photoEnsemble)
  addPhoto('Photo Étiquette', store.photoEtiquette)
  addPhoto('Photo Détails', store.photoDetails)

  // Signature
  if (store.signatureData) {
    if (yPos > 245) { doc.addPage(); yPos = 20 }
    doc.setFontSize(10.5)
    doc.text('Signature', 14, yPos)
    doc.addImage(store.signatureData, 'PNG', 14, yPos + 3, 60, 30)
    yPos += 38
  }

  return { doc, dateStr, operatorName }
}

async function enqueueOfflineReport(item) {
  const queue = (await localforage.getItem(OFFLINE_QUEUE_KEY)) || []
  queue.push(item)
  await localforage.setItem(OFFLINE_QUEUE_KEY, queue)
}

export async function flushPendingReportsQueue(formStore = null) {
  const queue = (await localforage.getItem(OFFLINE_QUEUE_KEY)) || []
  if (!Array.isArray(queue) || queue.length === 0) return { synced: 0 }

  const remaining = []
  let synced = 0

  for (const item of queue) {
    try {
      const res = await fetch(item.pdfDataUrl)
      const pdfBlob = await res.blob()
      const fd = new FormData()
      fd.append('file', pdfBlob, item.filename)
      fd.append('subject', item.subject)
      fd.append('to', item.to)
      fd.append('serialNumber', item.serialNumber || '')
      fd.append('typeMateriel', item.typeMateriel || '')
      fd.append('mode', item.mode || 'standard')
      fd.append('clientName', item.clientName || '')
      fd.append('clientAddress', item.clientAddress || '')
      fd.append('operatorName', item.operatorName || 'Opérateur')
      fd.append('payloadJson', JSON.stringify(item.payload || {}))

      const saved = await submitReportToServer(fd)
      synced++
      if (formStore && item.draftId) {
        await formStore.updateDraftStatus(item.draftId, 'envoye', saved.report?.report_uid || null)
      }
    } catch {
      remaining.push(item)
    }
  }

  await localforage.setItem(OFFLINE_QUEUE_KEY, remaining)
  return { synced, remaining: remaining.length }
}

export const generatePDF = async (store, mode, sendToBackend = false) => {
  const configStore = useConfigStore()
  const { doc, dateStr, operatorName } = buildReportPdfDocument(store, mode)
  const cleanSn = (store.serialNumber || 'SN').trim()

  if (!sendToBackend) {
    doc.save(`rapport-${cleanSn}.pdf`)
    return { success: true, message: 'Téléchargement lancé.' }
  }

  const filename = `rapport-${cleanSn}-${Date.now()}.pdf`
  const targetEmail = configStore.profile?.defaultReportEmail || 'contact@hopicile.fr'
  const structuredPayload = store.buildStructuredPayload()
  const clientDisplay = mode === 'sav' ? store.clientNameSav : store.clientName
  const subject = `Rapport ${cleanSn} (${mode.toUpperCase()}) - ${dateStr}`

  try {
    const pdfBlob = doc.output('blob')
    const formData = new FormData()
    formData.append('file', pdfBlob, filename)
    formData.append('subject', subject)
    formData.append('text', `Rapport de contrôle effectué par ${operatorName} sur l'appareil ${cleanSn}.`)
    formData.append('to', targetEmail)
    formData.append('serialNumber', cleanSn === 'SN' ? '' : cleanSn)
    formData.append('typeMateriel', store.typeMateriel || '')
    formData.append('mode', mode || 'standard')
    formData.append('clientName', clientDisplay || '')
    formData.append('clientAddress', store.clientAddress || '')
    formData.append('operatorName', operatorName)
    formData.append('payloadJson', JSON.stringify(structuredPayload))

    const result = await submitReportToServer(formData)
    return {
      success: true,
      reportUid: result.report?.report_uid || null,
      emailSent: result.emailSent,
      message: result.message || 'Rapport archivé sur le serveur et envoyé par mail !'
    }
  } catch (err) {
    // Si coupure réseau sur le terrain : mise en file d'attente automatique hors-ligne !
    try {
      const pdfDataUrl = doc.output('datauristring')
      await enqueueOfflineReport({
        draftId: store.currentDraftId,
        pdfDataUrl,
        filename,
        subject,
        to: targetEmail,
        serialNumber: cleanSn === 'SN' ? '' : cleanSn,
        typeMateriel: store.typeMateriel || '',
        mode: mode || 'standard',
        clientName: clientDisplay || '',
        clientAddress: store.clientAddress || '',
        operatorName,
        payload: structuredPayload,
        queuedAt: new Date().toISOString()
      })
      return {
        success: true,
        queuedOffline: true,
        message: '📶 Hors réseau : rapport mis en file d\'attente sécurisée. Il sera archivé et envoyé automatiquement dès le retour de la connexion !'
      }
    } catch {
      return { success: false, message: 'Erreur lors de l\'envoi : ' + err.message }
    }
  }
}
