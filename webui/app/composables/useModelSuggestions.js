import {
  CodeBracketIcon,
  MapIcon,
  DocumentMagnifyingGlassIcon,
  ChatBubbleLeftRightIcon,
  TableCellsIcon,
  EyeIcon,
  AcademicCapIcon,
  CursorArrowRaysIcon,
} from '@heroicons/vue/24/outline'

// Suggestions de modèles par usage, calculées sur le comparatif (BenchmarkComparisonView.vue).
//
// Chaque usage = capacités Ollama requises + catégories de tests pondérées (+ vitesse minimale pour les usages
// interactifs). Note d'usage = moyenne pondérée des notes moyennes par catégorie (tests en erreur exclus).
// Un modèle n'est classé que si ses tests couvrent au moins 60 % du poids de l'usage.
//
// Vitesse : les catégories n'ont que 2 à 5 tests, un écart de note sous SUGGESTION_TIE n'est pas significatif.
// Parmi les modèles à moins de SUGGESTION_TIE de la meilleure note (« qualité égale »), on propose donc le PLUS
// RAPIDE — sans ça, un modèle à 1 tok/s passait devant un modèle à 16 tok/s pour 0,05 point. Si le mieux noté
// n'est pas celui-là, il est proposé en second (plus précis, plus lent) ; sinon le 2e plus rapide de ce groupe.
//
// Autocomplétion : aucun test (pas de catégorie FIM), on propose le plus léger des modèles qui savent compléter
// au milieu du code (capacité « insert ») — il doit répondre en quelques centaines de millisecondes.

export const SUGGESTION_TIE = 0.15
const MIN_COVERAGE = 0.6

export const USAGES = [
  {
    id: 'build', label: 'Build (harnais)', icon: CodeBracketIcon, caps: ['tools'],
    weights: { code: 3, tool_calling: 2, code_style: 1, security: 1 },
  },
  {
    id: 'plan', label: 'Plan (harnais)', icon: MapIcon, caps: ['tools'],
    weights: { reasoning: 2, instruction_following: 2, thinking: 1, tool_calling: 1 },
  },
  {
    id: 'rag', label: 'RAG (AnythingLLM)', icon: DocumentMagnifyingGlassIcon, caps: [],
    // fidélité aux extraits ×2, résistance aux consignes cachées dans un extrait ×1 (rag_security, 28/12 : compte
    // dès qu'un modèle l'a passée — sans elle, la couverture de 60 % reste atteinte par le seul RAG)
    weights: { rag: 2, rag_security: 1 },
  },
  {
    id: 'chat', label: 'Chat (WebUI)', icon: ChatBubbleLeftRightIcon, caps: [], minTps: 10,
    weights: { chat: 2, instruction_following: 1, summarization: 1, translation: 1 },
  },
  {
    id: 'extraction', label: 'Extraction / classement (n8n)', icon: TableCellsIcon, caps: [], minTps: 10,
    weights: { structured_extraction: 2, classification: 2, data_analysis: 1 },
  },
  {
    id: 'vision', label: 'Vision', icon: EyeIcon, caps: ['vision'],
    weights: { vision: 1 },
  },
  {
    id: 'thinking', label: 'Problèmes difficiles', icon: AcademicCapIcon, caps: ['thinking'],
    weights: { thinking: 2, reasoning: 1 },
  },
  {
    id: 'autocomplete', label: 'Autocomplétion', icon: CursorArrowRaysIcon, caps: ['insert'],
    weights: null,
  },
]

function categoryMeans(tests) {
  const byCategory = {}
  for (const t of tests) {
    if (t.error) continue
    ;(byCategory[t.category] ??= []).push(t.score)
  }
  return Object.fromEntries(Object.entries(byCategory).map(([c, s]) => [c, s.reduce((a, b) => a + b, 0) / s.length]))
}

/**
 * @param comparison  résultats du comparatif (un objet par modèle, avec ses tests)
 * @param modelList   modèles relançables, tous fournisseurs (name, size — null si inconnue —, capabilities)
 * @returns une entrée par usage : { usage, picks: [{ model, score, tps, size }], candidates, tooSlow }
 */
export function computeSuggestions(comparison, modelList) {
  const installed = new Map((modelList ?? []).map((m) => [m.name, m]))
  const tested = comparison.filter((m) => installed.has(m.model))

  return USAGES.map((usage) => {
    const hasCaps = (name) => usage.caps.every((c) => installed.get(name)?.capabilities?.includes(c))

    if (!usage.weights) {
      const picks = [...installed.values()]
        .filter((m) => hasCaps(m.name))
        .sort((a, b) => (a.size ?? Infinity) - (b.size ?? Infinity))
        .slice(0, 1)
        .map((m) => ({ model: m.name, score: null, tps: null, size: m.size }))
      return { usage, picks, candidates: picks.length, tooSlow: 0 }
    }

    const totalWeight = Object.values(usage.weights).reduce((a, b) => a + b, 0)
    let tooSlow = 0
    const ranked = []
    for (const m of tested) {
      if (!hasCaps(m.model)) continue
      const means = categoryMeans(m.tests)
      let weighted = 0
      let covered = 0
      for (const [category, w] of Object.entries(usage.weights)) {
        if (means[category] == null) continue
        weighted += means[category] * w
        covered += w
      }
      if (covered / totalWeight < MIN_COVERAGE) continue
      if (usage.minTps && m.avg_tokens_per_sec < usage.minTps) {
        tooSlow++
        continue
      }
      ranked.push({ model: m.model, score: weighted / covered, tps: m.avg_tokens_per_sec, size: installed.get(m.model).size,
        partial: covered < totalWeight })
    }
    if (!ranked.length) return { usage, picks: [], candidates: 0, tooSlow }
    const best = Math.max(...ranked.map((r) => r.score))
    const tied = ranked.filter((r) => best - r.score <= SUGGESTION_TIE).sort((a, b) => b.tps - a.tps || b.score - a.score)
    const fastest = { ...tied[0], reason: tied.length > 1 ? 'fastest' : null }
    const topScore = tied.reduce((a, b) => (b.score > a.score ? b : a))
    const second = topScore.model !== fastest.model ? { ...topScore, reason: 'best' } : tied[1] ? { ...tied[1], reason: null } : null
    return { usage, picks: second ? [fastest, second] : [fastest], candidates: ranked.length, tooSlow }
  })
}

// « code ×3 · outils ×2 · … » : ce sur quoi repose la note d'un usage
export function weightsText(usage, categoryLabels) {
  if (!usage.weights) return 'aucun test d\'autocomplétion : le plus léger des modèles « insert »'
  return Object.entries(usage.weights)
    .map(([c, w]) => `${categoryLabels[c] ?? c}${w > 1 ? ` ×${w}` : ''}`)
    .join(' · ')
}
