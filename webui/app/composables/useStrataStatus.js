// Suivi de Strata pendant un redémarrage (après « Appliquer » dans son onglet, ou « Utiliser » dans le catalogue) :
// interroge /api/providers/<id>/strata/status toutes les 3 s jusqu'à ce que le serveur réponde. Un changement de
// modèle télécharge d'abord ses fichiers (plusieurs Go) : `lastLine` montre où en est le démarrage.
import { ref, onUnmounted } from 'vue'

export function useStrataStatus() {
  const waiting = ref(false)
  const lastLine = ref('')
  const readyModel = ref(null)
  let timer = null
  let stopped = false

  async function waitReady(providerId) {
    waiting.value = true
    lastLine.value = ''
    readyModel.value = null
    stopped = false
    // le conteneur vient d'être recréé : attendre un peu avant le premier essai (l'ancien répondrait encore)
    await new Promise((r) => { timer = setTimeout(r, 3000) })
    while (!stopped) {
      const s = await $fetch(`/api/providers/${providerId}/strata/status`).catch(() => null)
      if (s?.last_line) lastLine.value = s.last_line
      if (s?.ready) {
        readyModel.value = s.model
        break
      }
      await new Promise((r) => { timer = setTimeout(r, 3000) })
    }
    waiting.value = false
  }

  onUnmounted(() => {
    stopped = true
    clearTimeout(timer)
  })

  return { waiting, lastLine, readyModel, waitReady }
}
