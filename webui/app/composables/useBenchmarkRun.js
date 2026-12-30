import { ref, reactive, computed } from 'vue'
import { createEstimator, JUDGE_SEC, remainingTime } from '~/utils/benchmarkEstimate'

// État du run de benchmark en cours (ou du dernier run), partagé entre
// BenchmarkRunner.vue (page Tests, qui le déclenche) et Monitoring.vue (barre
// globale, toujours montée — voir app.vue) : état module-level plutôt que
// useState local à un composant, pour survivre à un changement de page (le
// benchmark tourne côté serveur via un stream HTTP, la navigation ne doit pas
// couper l'affichage de sa progression).

const running = ref(false)
const errorMessage = ref('')
const results = reactive({})
const modelOrder = ref([])
const expandedModels = ref(new Set())
const showResultsModal = ref(false)
// lancement refusé (409) parce qu'un autre run tourne : la fenêtre propose de l'arrêter
const blockedByOtherRun = ref(false)
let abortController = null
const withJudge = ref(true)
const judgeOnly = ref(false) // le run ne fait que noter des réponses déjà enregistrées

// Notation en cours : { model (null = run enregistré), run_id, judge, count, done } — le juge passe après les tests de chaque modèle
const judging = ref(null)
const judgeFinished = ref(false) // toutes les réponses du dernier run enregistré ont leur note

// Pause / reprise (voir pauseBenchmark() dans benchmark.service.ts) : `pausedRun` = run en pause à reprendre,
// lu sur le serveur (fichier .data/paused-run.json) — il survit donc à un rechargement de page ou du PC
const pausedRun = ref(null)
const pausing = ref(false)

async function loadPausedRun() {
  try {
    pausedRun.value = await $fetch('/api/benchmark/paused')
  } catch {
    pausedRun.value = null
  }
}

// Chronomètre (temps réel, horloge du navigateur) : début du run, puis début/fin de chaque modèle et début du
// test en cours. Contrairement à modelElapsedSec (somme des durées de génération), il compte TOUT : chargement
// du modèle, passages du juge, tests plantés. `now` avance chaque seconde pendant le run pour l'affichage.
// Perdu au rechargement de la page (comme le reste de l'état du run).
const runStartedAt = ref(null)
const runEndedAt = ref(null)
const now = ref(Date.now())
let ticker = null

function startTicker() {
  clearInterval(ticker)
  now.value = Date.now()
  ticker = setInterval(() => { now.value = Date.now() }, 1000)
}

function stopTicker() {
  clearInterval(ticker)
  ticker = null
  now.value = Date.now()
}

// secondes écoulées entre deux instants (ms) ; fin absente = encore en cours
function wallSec(startedAt, endedAt) {
  if (!startedAt) return null
  return Math.max(0, Math.floor(((endedAt ?? now.value) - startedAt) / 1000))
}

const runWallSec = computed(() => wallSec(runStartedAt.value, runEndedAt.value))
const modelWallSec = (model) => wallSec(results[model]?.startedAt, results[model]?.endedAt)
// test en cours : depuis le dernier résultat reçu (ou le début du modèle pour le premier test)
const currentTestSec = (model) => results[model]?.status === 'running' ? wallSec(results[model].testStartedAt) : null

function modelProgressPercent(model) {
  const entry = results[model]
  if (!entry?.testCount) return 0
  return Math.round((entry.tests.length / entry.testCount) * 100)
}

function modelElapsedSec(model) {
  return (results[model]?.tests ?? []).reduce((sum, t) => sum + (t.elapsed_sec ?? 0), 0)
}

// Durées de référence (comparatif), lues au lancement : elles ne changent pas pendant le run
const comparison = ref([])
const estimator = computed(() => createEstimator(comparison.value))
async function loadReferences() {
  try {
    comparison.value = await $fetch('/api/benchmark/comparison')
  } catch {
    comparison.value = [] // pas d'estimation, le run n'en dépend pas
  }
}

// Temps restant estimé { total, perModel, approx }, corrigé par la vitesse réelle du run ; null hors run ou sans référence
const remaining = computed(() => {
  if (!running.value || !comparison.value.length) return null
  return remainingTime(modelOrder.value.map((model) => ({
    model,
    status: results[model].status,
    ids: results[model].ids ?? [],
    tests: results[model].tests,
    skipped: results[model].skipped,
    currentSec: currentTestSec(model),
  })), estimator.value, withJudge.value)
})
// + les réponses d'un run enregistré en train d'être notées (reprise d'une pause) : elles ne sont à aucun modèle du run
const remainingSec = computed(() => {
  if (!remaining.value) return null
  const saved = judging.value && !judging.value.model ? (judging.value.count - judging.value.done) * JUDGE_SEC : 0
  return Math.round(remaining.value.total + saved)
})
// heure de fin (ms), arrondie à la minute pour que l'affichage ne saute pas à chaque seconde
const expectedEndAt = computed(() => (remaining.value ? Math.round((now.value + remainingSec.value * 1000) / 60000) * 60000 : null))

const totalElapsedSec = computed(() => {
  return modelOrder.value.reduce((sum, model) => sum + modelElapsedSec(model), 0)
})

const modelsDoneCount = computed(() => {
  return modelOrder.value.filter((m) => ['done', 'stopped'].includes(results[m]?.status)).length
})

const globalProgressPercent = computed(() => {
  // chaque modèle peut avoir son propre nombre de tests (relance des tests ratés : plan par modèle)
  // (modèle arrêté : seuls ses tests passés comptent, sinon le run ne finirait jamais à 100 %)
  const totalPlanned = modelOrder.value.reduce((sum, m) => sum + (results[m]?.status === 'stopped' ? results[m].tests.length : results[m]?.testCount ?? 0), 0)
  if (!totalPlanned) return 0
  const completed = modelOrder.value.reduce((sum, m) => sum + (results[m]?.tests.length ?? 0), 0)
  return Math.round((completed / totalPlanned) * 100)
})

function onToggleModel(model, event) {
  if (event.target.open) {
    expandedModels.value.add(model)
  } else {
    expandedModels.value.delete(model)
  }
}

function handleEvent(event) {
  switch (event.event) {
    case 'model_start':
      if (!results[event.model]) {
        modelOrder.value.push(event.model)
      }
      results[event.model] = {
        ...results[event.model],
        status: 'running',
        detectedTypes: event.detected_types,
        testCount: event.test_count,
        tests: [],
        startedAt: Date.now(),
        endedAt: null,
        testStartedAt: Date.now(),
      }
      expandedModels.value.add(event.model)
      break
    case 'test_result':
      if (results[event.model]) {
        // wallSec : temps réel du test, chargement compris (sert à corriger l'estimation du temps restant)
        results[event.model].tests.push({ ...event, wallSec: (Date.now() - results[event.model].testStartedAt) / 1000 })
        results[event.model].testStartedAt = Date.now()
      }
      break
    case 'judge_start':
      judgeFinished.value = false
      judging.value = { model: event.model, run_id: event.run_id ?? null, judge: event.judge_model, count: event.count, done: 0 }
      break
    case 'test_judged': {
      if (judging.value) judging.value.done++
      // run enregistré noté après coup : ses modèles ne sont pas dans la fenêtre
      const tests = event.run_id ? null : results[event.model]?.tests
      const i = tests?.findIndex((t) => t.test_id === event.test_id && t.options?.seed === event.options?.seed) ?? -1
      if (i !== -1) tests[i] = { ...tests[i], ...event, judge_pending: event.judge_pending ?? false }
      break
    }
    case 'run_judged':
      judgeFinished.value = !event.pending
      judging.value = null
      break
    case 'model_done':
      judging.value = null
      if (results[event.model]) {
        Object.assign(results[event.model], {
          status: 'done',
          stopping: null,
          endedAt: Date.now(),
          avgScore: event.avg_score,
          avgTokensPerSec: event.avg_tokens_per_sec,
          verdict: event.verdict,
        })
      }
      break
    case 'model_stopped': {
      judging.value = null
      // arrêté seul (annulé ou mis en pause) ; note absente s'il n'avait encore rien passé
      const entry = results[event.model]
      if (entry) {
        Object.assign(entry, { status: 'stopped', stopAction: event.action, stopping: null,
          endedAt: entry.startedAt ? Date.now() : null,
          avgScore: event.avg_score, avgTokensPerSec: event.avg_tokens_per_sec, verdict: event.verdict })
      }
      break
    }
    case 'tests_skipped':
      // tests écartés par Python faute de capacité (garde-fou, la WebUI filtre déjà) : gardés pour affichage
      if (results[event.model]) results[event.model].skipped = event.test_ids
      break
    case 'notice': // seulement un juge en panne (le run continue) ; les autres notices sont de simples informations
      if (event.judge) errorMessage.value = event.message
      break
    case 'error':
      errorMessage.value = event.message
      // modèle introuvable : jamais démarré, il ne doit pas rester « en attente » (ni compter dans le temps restant)
      if (results[event.model]?.status === 'pending') Object.assign(results[event.model], { status: 'stopped', stopAction: 'error', stopping: null })
      break
  }
}

// `plan` (optionnel) : { modèle: [ids de tests] } — tests propres à chaque modèle, remplace models/testIds
// `resume` : reprendre le run en pause — le serveur prend plan, réglages et juge dans son fichier
// `judgeRuns` (ids) : noter les réponses de runs enregistrés, sans relancer leurs modèles ; `rejudge` : même déjà notées
async function runBenchmark({ models = [], testIds = [], judgeModel, options, plan, judgeRuns, rejudge, resume = false }) {
  if (plan) {
    models = Object.keys(plan)
    testIds = []
  }
  running.value = true
  errorMessage.value = ''
  judging.value = null
  judgeOnly.value = !models.length
  judgeFinished.value = false
  blockedByOtherRun.value = false
  showResultsModal.value = true
  Object.keys(results).forEach((k) => delete results[k])
  expandedModels.value = new Set()
  modelOrder.value = [...models]
  for (const model of modelOrder.value) {
    results[model] = { status: 'pending', testCount: plan ? plan[model].length : testIds.length, tests: [],
      ids: plan ? plan[model] : testIds }
  }
  withJudge.value = !!(resume ? pausedRun.value?.judgeModel : judgeModel)
  loadReferences()
  abortController = new AbortController()
  runStartedAt.value = Date.now()
  runEndedAt.value = null
  startTicker()

  try {
    const response = await fetch('/api/benchmark/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(resume ? { resume: true } : plan ? { plan, judgeModel, options } : judgeRuns ? { judgeRuns, rejudge, judgeModel } : { models, testIds, judgeModel, options }),
      signal: abortController.signal,
    })
    if (!response.ok || !response.body) {
      // message du serveur (ex. 409 « un benchmark est déjà en cours ») plutôt qu'un message générique
      const detail = await response.json().catch(() => null)
      blockedByOtherRun.value = response.status === 409
      throw new Error(detail?.statusMessage || detail?.message || 'Échec du lancement du benchmark')
    }

    if (resume) pausedRun.value = null // le serveur a repris le run : plus rien en pause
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
        if (!line.trim()) continue
        handleEvent(JSON.parse(line))
      }
    }
  } catch (e) {
    if (e.name !== 'AbortError') {
      errorMessage.value = e.message ?? 'Erreur pendant le benchmark'
    }
  } finally {
    running.value = false
    judging.value = null
    runEndedAt.value = Date.now()
    // run coupé (annulation, erreur) : le modèle en cours s'arrête aussi au chronomètre
    for (const model of modelOrder.value) {
      if (results[model]?.startedAt && !results[model].endedAt) results[model].endedAt = runEndedAt.value
    }
    stopTicker()
    pausing.value = false
    for (const model of modelOrder.value) if (results[model]) results[model].stopping = null
    // compte exact des tests restants d'un modèle mis en pause (il a pu en finir un, ou tout finir, entre-temps)
    loadPausedRun()
  }
}

// Arrête le run en notant les tests restants (le test en cours est perdu et sera repassé)
async function pauseBenchmark() {
  pausing.value = true
  try {
    const paused = await $fetch('/api/benchmark/pause', { method: 'POST' })
    pausedRun.value = paused.remaining || paused.judge_runs?.length ? paused : null
  } catch (e) {
    pausing.value = false
    errorMessage.value = e?.data?.statusMessage ?? 'Impossible de mettre le benchmark en pause'
  }
}

// Arrête UN modèle du run, en cours ou en attente ; les autres continuent. action : « cancel » (tests restants
// abandonnés) ou « pause » (à reprendre plus tard, comme un run en pause). `stopping` : demande envoyée, le script
// confirme par model_stopped. Un modèle en attente est retiré tout de suite : le script ne le dira qu'à son tour.
async function stopModel(model, action) {
  const entry = results[model]
  if (!running.value || !entry || entry.stopping) return
  entry.stopping = action
  errorMessage.value = ''
  try {
    const { paused } = await $fetch('/api/benchmark/stop-model', { method: 'POST', body: { model, action } })
    if (paused) pausedRun.value = paused.remaining || paused.judge_runs?.length ? paused : null
    if (results[model]?.status === 'pending') Object.assign(results[model], { status: 'stopped', stopAction: action, stopping: null })
  } catch (e) {
    if (results[model]) results[model].stopping = null
    errorMessage.value = e?.data?.message ?? "Impossible d'arrêter ce modèle"
  }
}

function resumeBenchmark() {
  if (!pausedRun.value) return
  return runBenchmark({ plan: pausedRun.value.plan, resume: true })
}

// Abandonne le run en pause : les tests déjà passés restent au comparatif
async function discardPausedRun() {
  await $fetch('/api/benchmark/paused', { method: 'DELETE' }).catch(() => {})
  pausedRun.value = null
}

// Couper le flux suffit normalement (le serveur arrête le script à la fermeture de la connexion) ; l'appel à
// /stop arrête en plus un run que cette page ne suit pas (lancé avant un rechargement)
async function cancelBenchmark() {
  abortController?.abort()
  await stopBenchmark()
}

async function stopBenchmark() {
  try {
    await $fetch('/api/benchmark/stop', { method: 'POST' })
    blockedByOtherRun.value = false
    errorMessage.value = ''
  } catch {
    errorMessage.value = "Impossible d'arrêter le benchmark en cours"
  }
}

// Efface le dernier run consulté (bouton "OK" de BenchmarkResultsModal) : au
// contraire de la simple fermeture (@close, qui ne fait que masquer la
// modale), ceci vide modelOrder — ce qui fait aussi disparaître le bouton
// "Voir le dernier run" de Monitoring.vue, dont l'affichage dépend de
// modelOrder.length.
function resetRun() {
  Object.keys(results).forEach((k) => delete results[k])
  modelOrder.value = []
  judgeOnly.value = false
  runStartedAt.value = null
  runEndedAt.value = null
  expandedModels.value = new Set()
  errorMessage.value = ''
  blockedByOtherRun.value = false
  showResultsModal.value = false
}

export function useBenchmarkRun() {
  return {
    running,
    errorMessage,
    results,
    modelOrder,
    expandedModels,
    judging,
    judgeOnly,
    judgeFinished,
    showResultsModal,
    onToggleModel,
    modelProgressPercent,
    modelElapsedSec,
    totalElapsedSec,
    runWallSec,
    remaining,
    remainingSec,
    expectedEndAt,
    stopModel,
    modelWallSec,
    currentTestSec,
    modelsDoneCount,
    globalProgressPercent,
    runBenchmark,
    cancelBenchmark,
    stopBenchmark,
    blockedByOtherRun,
    resetRun,
    pausedRun,
    pausing,
    loadPausedRun,
    pauseBenchmark,
    resumeBenchmark,
    discardPausedRun,
  }
}
