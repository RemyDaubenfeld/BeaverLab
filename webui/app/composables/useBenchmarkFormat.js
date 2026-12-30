// Formatage partagé entre BenchmarkRunner.vue (résultats en direct) et les
// composants de l'onglet "Résultats" (runs stockés) — mêmes couleurs et même
// format de durée des deux côtés.

// Couleurs du barème étoilé / score final : rouge (1) -> vert foncé (5).
const scoreColors = {
  1: 'text-bc-danger',
  2: 'text-bc-orange',
  3: 'text-bc-warning',
  4: 'text-bc-green',
  5: 'text-bc-green-dark',
}

export function scoreColorClass(score) {
  return scoreColors[Math.round(score)] ?? 'text-bc-text-muted'
}

// chronomètre : « 4:07 » puis « 1:04:07 » au-delà d'une heure (secondes entières, pas d'arrondi qui saute)
export function formatClock(seconds) {
  if (seconds == null) return '—'
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const sec = String(seconds % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

export function formatDuration(seconds) {
  if (!seconds || seconds <= 0) return '0s'
  if (seconds < 60) return `${Math.round(seconds)}s`
  if (seconds < 3600) {
    const minutes = Math.floor(seconds / 60)
    const rest = Math.round(seconds % 60)
    return `${minutes}m ${rest}s`
  }
  // au-delà d'une heure (estimations de « Compléter les tests manquants ») : les secondes ne disent plus rien
  const totalMinutes = Math.round(seconds / 60) // arrondi avant découpage : 7199 s → « 2h 00m », pas « 1h 60m »
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  return `${hours}h ${String(minutes).padStart(2, '0')}m`
}

// Durée ESTIMÉE, signe compris : « ≈ 12m », « ≈ 2h 10m », « < 1m » — à la minute, pour ne pas sauter chaque seconde
export function formatRemaining(seconds) {
  if (seconds == null) return '—'
  if (seconds < 60) return '< 1m'
  const minutes = Math.round(seconds / 60)
  return `≈ ${minutes < 60 ? `${minutes}m` : formatDuration(minutes * 60)}`
}

// instant (ms) → heure locale « 23:40 », avec le jour si ce n'est pas aujourd'hui : « mer. 03:15 »
export function formatTimeOfDay(ms) {
  const date = new Date(ms)
  const day = date.toDateString() === new Date().toDateString() ? {} : { weekday: 'short' }
  return date.toLocaleTimeString('fr-FR', { ...day, hour: '2-digit', minute: '2-digit' })
}

// Ce qui reste d'un run en pause : « 3 tests restants sur 20, et des réponses à noter »
export function formatPausedLeft({ remaining, total, judge_runs: judgeRuns }) {
  const tests = remaining ? `${remaining} test${remaining > 1 ? 's' : ''} restant${remaining > 1 ? 's' : ''} sur ${total}` : ''
  const judge = judgeRuns?.length ? 'des réponses à noter' : ''
  return tests && judge ? `${tests}, et ${judge}` : tests || (judge && `Il reste ${judge}`)
}

// Profil d'alimentation enregistré avec un test (power_state() dans benchmark.py) : il change les vitesses
// (mesuré le 23/11 : 8,1 tok/s en low-power, 10,5 en performance). Absent = test antérieur au 23/11.
export function formatPower(power) {
  if (!power || (power.profile == null && power.on_ac == null)) return 'alimentation non enregistrée (test antérieur)'
  const source = power.on_ac == null ? '' : power.on_ac ? ', secteur' : ', batterie'
  return `alimentation ${power.profile ?? 'profil inconnu'}${source}`
}

// Vitesse mesurée hors conditions de référence (performance sur secteur) : à ne pas comparer telle quelle
export function slowPower(power) {
  return !!power && ((power.profile != null && power.profile !== 'performance') || power.on_ac === false)
}

// Mémoire vive enregistrée avec un test (memory_state() dans benchmark.py) : elle change la vitesse des MoE et
// des modèles plus gros que la VRAM. Absente = test antérieur au 12/12, tous faits avec 24 Go (16 Go DDR4-3200 +
// 8 Go DDR4-2400 : tout à 2400 MT/s, et 8 Go en simple canal).
export function formatRam(ram) {
  if (!ram?.total_gb) return 'RAM non enregistrée (test antérieur au 12/12 : 24 Go = 16 + 8 Go, 2400 MT/s)'
  const modules = ram.modules_gb?.length
    ? new Set(ram.modules_gb).size === 1
      ? ` (${ram.modules_gb.length} × ${ram.modules_gb[0]} Go`
      : ` (${ram.modules_gb.join(' + ')} Go`
    : null
  const speed = ram.speed_mts ? `, ${ram.speed_mts} MT/s` : ''
  return `RAM ${ram.total_gb} Go${modules ? `${modules}${speed})` : speed ? ` (${speed.slice(2)})` : ''}`
}

export function speedTooltip(test) {
  const warn = slowPower(test.power) ? '\nMesurée hors mode performance sur secteur : vitesse plus basse, pas comparable.' : ''
  // test hors d'Ollama (backend présent : llama.cpp, serveur compatible OpenAI) : version et réglages du preset ou
  // du serveur qui changent la vitesse ; sinon version
  // d'Ollama (absente = test antérieur à son enregistrement, 25/11, passage de 0.31.1 à 0.40.18)
  const preset = test.backend?.preset ?? {}
  const version = test.backend
    ? [`${test.backend.name ?? 'llama.cpp'} ${test.backend.version ?? '(version inconnue)'}`, preset['n-cpu-moe'] && `n-cpu-moe ${preset['n-cpu-moe']}`, preset['ctx-size'] && `contexte ${preset['ctx-size']}`].filter(Boolean).join(' · ')
    : test.ollama_version ? `Ollama ${test.ollama_version}` : 'version d\'Ollama non enregistrée (test antérieur)'
  return `Réglages : ${formatRunOptions(test.options)}\n${formatPower(test.power)} · ${version}\n${formatRam(test.ram)}${warn}`
}

// Réglages de génération d'un run / d'un test (voir RUN_OPTIONS dans benchmark.py) → texte court.
// null = « valeur du modèle » ; options absentes = run antérieur à l'enregistrement des réglages.
export function formatRunOptions(options) {
  if (!options) return 'réglages non enregistrés (run antérieur)'
  const temp = options.temperature == null ? 'du modèle' : options.temperature
  const ctx = options.num_ctx == null ? 'du modèle' : options.num_ctx
  // seed absente = run antérieur à son ajout (23/11) : tirage aléatoire à l'époque
  const seed = options.seed == null ? 'aléatoire' : options.seed
  return `température ${temp} · contexte ${ctx} · ${options.num_predict} tokens max · seed ${seed}`
}

// Latence d'un modèle sur ses tests : (TTFT « à chaud », temps de chargement), en secondes.
// Seul le premier test paie le chargement du modèle en mémoire : on l'écarte du TTFT (le test au plus long
// load_sec) et on le rapporte à part. Même calcul que latency_summary() dans benchmark.py et
// latencySummary() dans results.service.ts.
export function latencySummary(tests) {
  let timed = (tests ?? []).filter((t) => t.ttft_sec != null)
  const loads = timed.map((t) => t.load_sec).filter((v) => v != null)
  const loadSec = loads.length ? Math.max(...loads) : null
  if (timed.length >= 2 && loads.length) {
    const cold = timed.reduce((a, b) => ((b.load_sec ?? 0) > (a.load_sec ?? 0) ? b : a))
    timed = timed.filter((t) => t !== cold)
  }
  const ttfts = timed.map((t) => t.ttft_sec).sort((a, b) => a - b)
  if (!ttfts.length) return { ttftSec: null, loadSec }
  const mid = Math.floor(ttfts.length / 2)
  return { ttftSec: ttfts.length % 2 ? ttfts[mid] : (ttfts[mid - 1] + ttfts[mid]) / 2, loadSec }
}

// secondes → « 0.21 s », « 4.2 s », « — »
export function formatSeconds(sec) {
  if (sec == null) return '—'
  return sec < 1 ? `${sec.toFixed(2)} s` : `${sec.toFixed(1)} s`
}

// Info-bulle de la cellule TTFT d'un test : de quoi se compose ce temps
export function ttftTooltip(test) {
  if (test.ttft_sec == null) return 'Temps avant le premier token : non mesuré (run antérieur ou test en erreur)'
  const lines = [`Temps avant le premier token : ${formatSeconds(test.ttft_sec)}`]
  if (test.load_sec != null) lines.push(`  chargement du modèle : ${formatSeconds(test.load_sec)}`)
  if (test.prompt_eval_sec != null) {
    lines.push(`  lecture du prompt : ${formatSeconds(test.prompt_eval_sec)}${test.prompt_tokens ? ` (${test.prompt_tokens} tokens)` : ''}`)
  }
  return lines.join('\n')
}

// Résumé de latence d'un modèle → « TTFT 0.21 s · chargement 4.2 s » (vide si rien de mesuré)
export function formatLatency(tests) {
  const { ttftSec, loadSec } = latencySummary(tests)
  const parts = []
  if (ttftSec != null) parts.push(`TTFT ${formatSeconds(ttftSec)}`)
  if (loadSec != null) parts.push(`chargement ${formatSeconds(loadSec)}`)
  return parts.join(' · ')
}

// test passé plusieurs fois dans un même run (répétitions, une seed par passage) : la seed le distingue à l'affichage
function repeated(tests, test) {
  return tests.filter((t) => t.test_id === test.test_id).length > 1
}

// infobulle de la note d'un test répété au comparatif (samples : un passage par seed, note = leur moyenne)
function samplesTitle(test) {
  if (!test.samples) return undefined
  return `Moyenne de ${test.samples.length} passages : ${test.samples.map((s) => `seed ${s.seed} → ${s.score}/5`).join(', ')}`
}

export function useBenchmarkFormat() {
  return { scoreColorClass, formatDuration, formatRemaining, formatTimeOfDay, formatRunOptions, formatSeconds, ttftTooltip, formatLatency, formatPower, slowPower, speedTooltip, formatClock, repeated, samplesTitle, formatPausedLeft }
}
