import { ref, computed } from 'vue'

// Réglage automatique d'un preset MoE de llama.cpp (n-cpu-moe / ubatch-size). État au niveau du module comme
// useBenchmarkRun.js : couper la requête arrête le réglage côté serveur, donc le flux ne doit dépendre ni de la
// fenêtre ni de la page. Un rechargement complet de la page, lui, coupe la requête.
// Un seul réglage à la fois : un autre essai sur la même carte graphique fausserait les mesures.

const target = ref(null) // { providerId, preset } du réglage en cours, ou du dernier
const running = ref(false)
const info = ref(null) // événement « start » : { layers, context, current, marginMib }
const trials = ref([]) // dans l'ordre des essais
const currentTrial = ref(null) // { cpuMoe, ubatch, full, startedAt } ; null entre deux essais
const result = ref(null) // { best, keepCurrent }, à la fin seulement
const stopped = ref(false) // arrêté par l'utilisateur : pas une erreur
const error = ref('')
const applying = ref(false)
const applied = ref(false)
const applyError = ref('')
let abortController = null

// chronomètre : horloge du navigateur, relue chaque seconde pendant le réglage
const startedAt = ref(null)
const now = ref(Date.now())
const secondsSince = (from) => (from ? Math.max(0, Math.floor((now.value - from) / 1000)) : 0)
const elapsedSec = computed(() => secondsSince(startedAt.value))
const trialSec = computed(() => secondsSince(currentTrial.value?.startedAt))

const sameTrial = (a, b) => !!a && !!b && a.cpuMoe === b.cpuMoe && a.ubatch === b.ubatch
const isTarget = (providerId, preset) => target.value?.providerId === providerId && target.value?.preset === preset
const tuneUrl = ({ providerId, preset }) => `/api/providers/${providerId}/presets/${encodeURIComponent(preset)}/tune`

function reset() {
  if (running.value) return
  target.value = null
  info.value = null
  trials.value = []
  currentTrial.value = null
  result.value = null
  stopped.value = false
  error.value = ''
  applied.value = false
  applyError.value = ''
}

function handleEvent(e) {
  switch (e.event) {
    case 'start':
      info.value = { layers: e.layers, context: e.context, current: e.current, marginMib: e.marginMib }
      break
    case 'trial_start':
      currentTrial.value = { cpuMoe: e.cpuMoe, ubatch: e.ubatch, full: e.full, startedAt: Date.now() }
      break
    case 'trial': {
      // la vérification finale renvoie un essai déjà affiché : elle met sa ligne à jour
      const i = trials.value.findIndex((t) => sameTrial(t, e))
      if (i >= 0) trials.value[i] = e
      else trials.value.push(e)
      currentTrial.value = null
      break
    }
    case 'done':
      result.value = { best: e.best, keepCurrent: e.keepCurrent }
      break
    case 'error':
      error.value = e.message
      break
  }
}

async function start(providerId, preset) {
  if (running.value) return
  reset()
  target.value = { providerId, preset }
  running.value = true
  startedAt.value = now.value = Date.now()
  const ticker = setInterval(() => { now.value = Date.now() }, 1000)
  abortController = new AbortController()
  let refused = '' // erreur avant le flux (benchmark en cours, conteneur introuvable…)
  try {
    const response = await fetch(tuneUrl(target.value), { method: 'POST', signal: abortController.signal })
    if (!response.ok || !response.body) {
      const detail = await response.json().catch(() => null)
      refused = detail?.statusMessage || detail?.message || 'Le réglage n\'a pas pu démarrer.'
      return
    }
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        if (line.trim()) handleEvent(JSON.parse(line))
      }
    }
  } catch {
    // arrêt demandé ou connexion coupée : distingués ci-dessous
  } finally {
    clearInterval(ticker)
    now.value = Date.now()
    if (refused) error.value = refused
    // flux terminé sans conclusion : arrêt demandé, sinon serveur redémarré ou connexion perdue
    else if (!result.value && !error.value) {
      if (abortController.signal.aborted) stopped.value = true
      else error.value = 'Réglage interrompu : la connexion au serveur a été coupée.'
    }
    currentTrial.value = null
    abortController = null
    running.value = false
  }
}

function stop() {
  abortController?.abort()
}

/** Écrit le meilleur essai dans models.ini ; renvoie true si c'est fait. */
async function apply() {
  const best = result.value?.best
  if (!best || applying.value) return false
  applying.value = true
  applyError.value = ''
  try {
    await $fetch(`${tuneUrl(target.value)}/apply`, { method: 'POST', body: { cpuMoe: best.cpuMoe, ubatch: best.ubatch } })
    applied.value = true
    return true
  } catch (e) {
    applyError.value = e?.data?.statusMessage ?? 'Échec de l\'écriture du preset.'
    return false
  } finally {
    applying.value = false
  }
}

export function usePresetTuning() {
  return {
    target, running, info, trials, currentTrial, result, stopped, error, applying, applied, applyError,
    elapsedSec, trialSec, sameTrial, isTarget, start, stop, apply, reset,
  }
}
