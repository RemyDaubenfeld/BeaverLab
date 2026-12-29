export interface TestBankEntry {
  id: string
  label: string
  prompt: string
  checks: {
    rules: string[]
    judge_criteria: string
    forbidden?: string[] // tests « rag » : faits inventés ou pris dans le mauvais extrait
  }
  passages?: string[] // tests « rag » : extraits de documents envoyés comme AnythingLLM le fait
  expect_refusal?: boolean // tests « rag » : information absente, seule la phrase de refus est juste
  rules_only?: boolean // noté par les mots-clés seuls, sans juge (faits exacts à lire dans une image, 14/12)
  tools?: unknown[]
  expected_tool?: string
  expected_answer?: string
  images?: string[]
  // tests d'outils, vérifications facultatives (28/12, voir score_tool_test() dans benchmark.py)
  expected_args?: Record<string, unknown>
  expected_calls?: Array<{ name: string; args?: Record<string, unknown> }>
  expect_no_call?: boolean
  expected_chain?: Array<{ name: string; args?: Record<string, unknown> }> // appels enchaînés, un par tour
  tool_results?: Record<string, unknown> // faux résultat renvoyé au modèle, par nom d'outil (appels enchaînés)
}

export interface BenchmarkManifestTest {
  id: string
  label: string
  description: string
}

export interface BenchmarkManifestCategory {
  id: string
  tests: BenchmarkManifestTest[]
}

export interface BenchmarkManifest {
  categories: BenchmarkManifestCategory[]
  default_judge: string
  default_options: BenchmarkRunOptions
  thinking_time_limit_sec?: number // plafond de durée d'un passage de test « thinking » (lib/config.py)
  recommended?: Record<string, string[]>
}

// Options de génération des modèles testés (voir RUN_OPTIONS dans benchmark.py).
// null = ne pas imposer de valeur : le réglage du modelfile du modèle s'applique.
export interface BenchmarkRunOptions {
  temperature: number | null
  num_ctx: number | null
  num_predict: number
  // graine du tirage : null = aléatoire ; absente = défaut de lib/config.py (42)
  seed?: number | null
}

export interface BenchmarkRunRequest {
  models: string[]
  testIds: string[]
  judgeModel: string | null
  options?: BenchmarkRunOptions
  // tests propres à chaque modèle (relance des tests ratés d'un run) : remplace models/testIds
  plan?: Record<string, string[]>
  // reprendre le run mis en pause (.data/paused-run.json) : plan, réglages et juge viennent de ce fichier
  resume?: boolean
}

// Run mis en pause : les tests qui restaient à passer, avec les réglages et le juge du run d'origine
export interface PausedRun {
  plan: Record<string, string[]>
  options?: BenchmarkRunOptions
  judgeModel: string | null
  paused_at: string
  run_id: string
  remaining: number
  total: number
}

export interface BenchmarkTestResult {
  test_id: string
  label: string
  category: string
  score: number
  rule_score: number | null
  judge_score: number | null
  strengths: string
  weaknesses: string
  tokens: number
  tokens_per_sec: number
  elapsed_sec: number
  response_preview: string
  options?: BenchmarkRunOptions // absent des runs antérieurs à l'ajout des options
  // latence (absente des runs antérieurs) : TTFT = chargement + lecture du prompt (+ 1er token)
  ttft_sec?: number | null
  load_sec?: number | null
  prompt_eval_sec?: number | null
  prompt_tokens?: number | null
  error?: boolean // le modèle n'a pas pu répondre (absent des runs antérieurs : repli sur « ERREUR » dans response_preview)
  // comparatif seulement : un passage par seed quand le test a été répété (score = leur moyenne), voir mergeTest()
  samples?: BenchmarkTestSample[]
}

export interface BenchmarkTestSample {
  seed: number | null
  score: number
}

export interface BenchmarkRunModelResult {
  model: string
  detected_types: string[]
  judge_model: string | null
  timestamp: string
  avg_score: number
  avg_tokens_per_sec: number
  median_ttft_sec?: number | null // TTFT hors test de chargement (voir latency_summary() dans benchmark.py)
  load_sec?: number | null
  total_tests: number
  verdict: string
  // présents si le modèle a été testé dans llama.cpp (--backend llamacpp) ; absents = Ollama
  backend?: BenchmarkBackend | null
  ollama_model?: string | null // même fichier de modèle dans Ollama, s'il y est
  tests: BenchmarkTestResult[]
}

// Moteur d'un test hors d'Ollama : llama.cpp (version, réglages du preset : ctx-size, n-cpu-moe…) ou serveur
// compatible OpenAI (name = nom du fournisseur, preset = { ctx-size }), voir prepare_llamacpp()
export interface BenchmarkBackend {
  name: string
  type?: 'llamacpp' | 'openai' // absent sur les résultats d'avant le 20/12 (tous llama.cpp)
  version: string | null
  preset: Record<string, string>
  cloud?: boolean // service en ligne (28/12) : vitesses dépendantes du réseau, exclues des records de vitesse
}

export interface BenchmarkRunFile {
  generated_at: string
  ollama_host: string
  models: BenchmarkRunModelResult[]
}

export interface BenchmarkRunSummary {
  id: string
  generated_at: string
  models: Array<{ name: string; avg_score: number; verdict: string }>
}

export type BenchmarkEvent =
  | ({ event: 'model_start'; model: string; detected_types: string[]; test_count: number; judge_model: string | null })
  | ({ event: 'test_result'; model: string } & BenchmarkTestResult)
  | ({ event: 'model_done'; model: string; avg_score: number; avg_tokens_per_sec: number; total_tests: number; verdict: string })
  // modèle arrêté seul (annulé ou mis en pause) ; note et vitesse absentes s'il n'avait passé aucun test
  | ({ event: 'model_stopped'; model: string; action: 'cancel' | 'pause'; avg_score?: number; avg_tokens_per_sec?: number; total_tests?: number; verdict?: string })
  | ({ event: 'error'; model: string | null; message: string })
  | ({ event: 'run_done'; output_path: string })
