// Durée estimée d'un benchmark, à partir du comparatif (durées des tests déjà passés). Fonctions pures.
//
// Durée d'un test, de la référence la plus sûre à la moins sûre :
//   1. ce modèle a déjà passé ce test ;  2. moyenne de ce modèle dans la même catégorie ;  3. moyenne de ce modèle ;
//   4. médiane des autres modèles sur ce test (modèle jamais testé : simple ordre de grandeur, `approx`).
// S'y ajoutent ce que `elapsed_sec` ne compte pas : le juge (judgeTime()), le second passage des tests de réflexion, le chargement.

// Le juge passe après les tests de chaque modèle (30/12) : son chargement, puis une note à la fois. Mesuré avec
// Qwen4 35B-A3B dans llama.cpp : 6 à 8 s par note.
export const JUDGE_SEC = 7
export const JUDGE_LOAD_SEC = 25
export const judgeTime = (count) => (count ? JUDGE_LOAD_SEC + count * JUDGE_SEC : 0)
const DEFAULT_LOAD_SEC = 15

const baseId = (id) => id.split('@')[0] // « id@43 » : le même test avec la seed 43
const mean = (values) => values.reduce((s, v) => s + v, 0) / values.length
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
const push = (map, key, value) => { if (!map.has(key)) map.set(key, []); map.get(key).push(value) }

export function createEstimator(comparison) {
  const models = new Map()
  const others = new Map() // id → durées chez tous les modèles
  const categories = new Map()
  const judged = new Set()
  for (const entry of comparison ?? []) {
    const ref = { load: entry.load_sec, tests: new Map(), byCategory: new Map(), all: [] }
    for (const t of entry.tests ?? []) {
      if (t.error || !t.elapsed_sec) continue
      const sec = t.elapsed_sec + (t.think_compare?.without?.elapsed_sec ?? 0)
      ref.tests.set(t.test_id, sec)
      push(ref.byCategory, t.category, sec)
      ref.all.push(sec)
      push(others, t.test_id, sec)
      categories.set(t.test_id, t.category)
      if (t.judge_score != null) judged.add(t.test_id)
    }
    if (ref.all.length) models.set(entry.model, ref)
  }
  const medians = new Map([...others].map(([id, values]) => [id, median(values)]))
  const anyTest = medians.size ? mean([...medians.values()]) : null

  // { sec, approx, judged } ; sec null : aucune référence du tout (comparatif vide)
  function test(model, planId) {
    const id = baseId(planId)
    const ref = models.get(model)
    const category = ref?.byCategory.get(categories.get(id))
    const sec = ref ? ref.tests.get(id) ?? mean(category ?? ref.all) : medians.get(id) ?? anyTest
    return { sec: sec ?? null, approx: !ref, judged: judged.has(id) }
  }

  const load = (model) => models.get(model)?.load ?? DEFAULT_LOAD_SEC

  // plan { modèle: [ids] } → durée par modèle et totale ; `approxModels` : jamais testés
  function plan(modelPlan, judge = true) {
    const perModel = {}
    const approxModels = []
    let unknown = 0
    for (const [model, ids] of Object.entries(modelPlan)) {
      const estimates = ids.map((id) => test(model, id))
      unknown += estimates.filter((e) => e.sec == null).length
      perModel[model] = estimates.reduce((s, e) => s + (e.sec ?? 0), 0) + (estimates.some((e) => e.sec != null) ? load(model) : 0)
        + (judge ? judgeTime(estimates.filter((e) => e.judged).length) : 0)
      if (!models.has(model)) approxModels.push(model)
    }
    return { perModel, total: Object.values(perModel).reduce((s, v) => s + v, 0), approxModels, unknown }
  }

  return { test, load, plan }
}

// Correction en cours de run : durée réelle / durée estimée des tests terminés (la machine peut être plus lente que
// le jour des références : dock branché, batterie…). PRIOR_SEC amortit le début : un seul test ne fait pas une tendance.
const PRIOR_SEC = 120
export function speedRatio(actualSec, estimatedSec) {
  return Math.min(4, Math.max(0.25, (actualSec + PRIOR_SEC) / (estimatedSec + PRIOR_SEC)))
}

// Temps restant d'un run. `entries` : [{ model, status, ids, tests: [{ test_id, options, wallSec }], skipped, currentSec }]
// status : pending | running | done | stopped. Renvoie { total, perModel, approx }, ou null sans aucune référence.
export function remainingTime(entries, estimator, judge = true) {
  const done = entries.map((e) => {
    let actual = 0
    let estimated = 0
    for (const t of e.tests) {
      const { sec } = estimator.test(e.model, t.test_id)
      if (sec == null || t.wallSec == null) continue
      actual += t.wallSec
      estimated += sec
    }
    return { actual, estimated }
  })
  // modèles en attente : tendance des modèles du run DÉJÀ connus (l'écart d'un modèle jamais testé vient de lui, pas du PC)
  const known = done.filter((_, i) => entries[i].tests.length && !estimator.test(entries[i].model, entries[i].tests[0].test_id).approx)
  const machine = speedRatio(known.reduce((s, d) => s + d.actual, 0), known.reduce((s, d) => s + d.estimated, 0))

  const perModel = {}
  let total = 0
  let approx = false
  let missing = false
  entries.forEach((e, i) => {
    if (e.status !== 'pending' && e.status !== 'running') return
    const passed = new Set(e.tests.flatMap((t) => [t.test_id, `${t.test_id}@${t.options?.seed}`]))
    const skipped = new Set(e.skipped ?? [])
    const left = e.ids.filter((id) => !passed.has(id) && !skipped.has(baseId(id))).map((id) => estimator.test(e.model, id))
    if (left.some((t) => t.sec == null)) missing = true
    if (left.some((t) => t.approx)) approx = true
    const running = e.status === 'running'
    const ratio = running && done[i].estimated ? speedRatio(done[i].actual, done[i].estimated) : machine
    let sec = left.reduce((s, t) => s + (t.sec ?? 0), 0) * ratio
    // le test en cours a déjà pris du temps — au plus sa propre durée estimée : il ne raccourcit pas les suivants
    if (running && left.length) sec -= Math.min(e.currentSec ?? 0, (left[0].sec ?? 0) * ratio)
    else if (!running && left.length) sec += estimator.load(e.model)
    if (judge) sec += judgeTime(e.tests.filter((t) => t.judge_pending).length + left.filter((t) => t.judged).length)
    perModel[e.model] = sec
    total += sec
  })
  return missing ? null : { total, perModel, approx }
}
