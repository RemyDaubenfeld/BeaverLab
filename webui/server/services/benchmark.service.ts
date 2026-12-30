import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BenchmarkManifest, BenchmarkRunRequest, PausedRun } from '../types/benchmark';
import { getOllamaUrl, getSettings } from './settings.service';

const execFileAsync = promisify(execFile);

// webui/server/services/benchmark.service.ts -> repo root/benchmark_tool/benchmark.py
const BENCHMARK_SCRIPT = fileURLToPath(new URL('../../../benchmark_tool/benchmark.py', import.meta.url));
const PYTHON_BIN = process.env.BENCHMARK_PYTHON_BIN || 'python3';

// Un fichier JSON par run (voir save_results() dans benchmark.py, appelé via
// --output) — l'historique complet est gardé, contrairement à l'ancien
// comportement où chaque run écrasait le précédent benchmark_results.json.
// Partagé avec results.service.ts, qui liste/lit/supprime ces fichiers.
export const RESULTS_DIR = fileURLToPath(new URL('../../../benchmark_tool/results/', import.meta.url));

// Le benchmark Python lit l'URL d'Ollama dans OLLAMA_BASE_URL (lib/config.py) : on lui passe celle des
// réglages de la WebUI, pour que gestion des modèles et benchmark parlent au même serveur.
// Partie 3 de l'étape 4bis (18/12) : adresse et clé API du fournisseur llama.cpp (modèles « llama.cpp/<preset> »
// de la liste mixte) — la clé en variable d'environnement, jamais en argument (lisible par tous avec `ps`).
// Un seul serveur llama.cpp par run : le fournisseur global s'il est de ce type (c'est de lui que viennent les
// presets proposés dans l'onglet Tests), sinon le premier de ce type — utile pour reprendre un run en pause
// lancé avant un changement de fournisseur global. Les résultats s'appellent « llama.cpp/<preset> », sans dire
// de quel serveur ils viennent.
export const benchmarkLlamacppProvider = () => {
  const { providers = [], global_provider } = getSettings();
  const llamacpp = providers.filter((p) => p.type === 'llamacpp');
  return llamacpp.find((p) => p.id === global_provider) ?? llamacpp[0];
};

function pythonEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, OLLAMA_BASE_URL: getOllamaUrl() };
  delete env.LLAMACPP_API_KEY; // jamais une clé héritée de l'environnement de la WebUI à la place de celle des réglages
  const llamacpp = benchmarkLlamacppProvider();
  if (llamacpp) {
    env.LLAMACPP_BASE_URL = llamacpp.url;
    if (llamacpp.api_key) env.LLAMACPP_API_KEY = llamacpp.api_key;
  }
  return env;
}

export type LogEmitter = {
  runId: string;
  onLine: (cb: (line: string) => void) => void;
  onClose: (cb: () => void) => void;
  stop: () => void;
};

// `withSettings: false` → défauts bruts de lib/config.py (affichés dans Paramétrage quand un réglage est vide)
export async function getBenchmarkManifest(models?: string[], withSettings = true): Promise<BenchmarkManifest> {
  const args = [BENCHMARK_SCRIPT, '--manifest'];
  if (models && models.length > 0) {
    args.push('--models', ...models);
  }
  const { stdout } = await execFileAsync(PYTHON_BIN, args, { timeout: 15000, maxBuffer: 10 * 1024 * 1024, env: pythonEnv() });
  const manifest: BenchmarkManifest = JSON.parse(stdout.trim());
  // les réglages de la WebUI (Paramétrage) priment sur les défauts de lib/config.py
  if (!withSettings) return manifest;
  const settings = getSettings();
  if (settings.default_judge) manifest.default_judge = settings.default_judge;
  // fusion, pas remplacement : des réglages enregistrés avant l'ajout d'une option (ex. seed) gardent
  // le défaut de lib/config.py pour celle-ci
  if (settings.benchmark_options) manifest.default_options = { ...manifest.default_options, ...settings.benchmark_options };
  return manifest;
}

// Un benchmark Python tourne-t-il déjà ? On interroge les PROCESSUS, pas une variable du serveur : le 18/11,
// deux runs se sont retrouvés en parallèle sur le même modèle. Le premier avait perdu sa page (rechargement de
// page ou du serveur de dev), qui avait réactivé le bouton de lancement alors que le processus Python
// continuait. Une variable en mémoire aurait été remise à zéro par ce même rechargement.
// Motif `pgrep`/`pkill` d'un run lancé par la WebUI : l'interpréteur Python suivi du script et de --stream-json
// (`^\S*python\S* ` : écarte les shells dont la ligne de commande contient le chemin, ex. un `grep benchmark.py`).
// Il reconnaît aussi un run lancé avant un rechargement de Nitro, que le serveur ne référence plus.
const RUN_PATTERN = `^\\S*python\\S* ${BENCHMARK_SCRIPT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} --stream-json`;

export async function isBenchmarkRunning(): Promise<boolean> {
  try {
    await execFileAsync('pgrep', ['-f', RUN_PATTERN], { timeout: 3000 });
    return true;
  } catch {
    return false; // code 1 : aucun processus
  }
}

// Arrête tout run en cours (SIGTERM), y compris un run orphelin dont le navigateur a perdu la trace
// (page rechargée, Nitro relancé). Renvoie false s'il n'y avait rien à arrêter.
export async function stopBenchmark(): Promise<boolean> {
  try {
    await execFileAsync('pkill', ['-f', RUN_PATTERN], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

// --- Pause / reprise ------------------------------------------------------------------------------
// Ollama ne sait pas suspendre une génération : « pause » = arrêter le script (le test en cours est perdu,
// il sera repassé) après avoir noté les tests qui restent. benchmark.py enregistre le run après chaque test,
// les tests déjà passés sont donc gardés (fichier du run + comparatif). « Reprendre » relance les tests
// restants dans un nouveau run, avec les mêmes réglages et le même juge — même après un redémarrage du PC.
//
// Le serveur suit le run qu'il a lancé : son plan, et les tests terminés (événements test_result) ou
// écartés faute de capacité (tests_skipped). Un run lancé avant un redémarrage de Nitro n'est pas suivi :
// il ne peut qu'être arrêté.

const PAUSED_RUN_PATH = fileURLToPath(new URL('../../.data/paused-run.json', import.meta.url));

interface ActiveRun {
  runId: string
  proc: ChildProcess
  plan: Record<string, string[]>
  options?: BenchmarkRunRequest['options']
  judgeModel: string | null
  done: Set<string> // `${modèle}\t${id du plan}` : id de test, ou « id@seed » pour une répétition
  skipped: Set<string> // `${modèle}\t${id de test}` écartés faute de capacité (toutes seeds confondues)
  finished: Set<string> // modèles terminés ou arrêtés
  stopped: Map<string, StopAction> // modèles arrêtés un par un (voir stopBenchmarkModel())
  toJudge: Set<string> // `${modèle}\t${id}@${seed}` : réponses reçues, pas encore notées par le juge
  judgeRuns: Set<string> // autres runs à noter au début de celui-ci, pas encore finis
  previousPaused: PausedRun | null // run déjà en pause quand celui-ci a démarré : à ne pas écraser
  pausedWhole: boolean // tout le run est en pause : son fichier est écrit, ne plus y toucher
}

// un test du plan est fait s'il a été passé avec SA seed (« id@seed »), ou écarté faute de capacité
const planDone = (run: ActiveRun, model: string, id: string) =>
  run.done.has(`${model}\t${id}`) || run.skipped.has(`${model}\t${id.split('@')[0]}`);
let activeRun: ActiveRun | null = null;

export function getPausedRun(): PausedRun | null {
  try {
    return JSON.parse(readFileSync(PAUSED_RUN_PATH, 'utf-8'));
  } catch {
    return null;
  }
}

export function clearPausedRun(): void {
  try {
    unlinkSync(PAUSED_RUN_PATH);
  } catch {
    // déjà absent
  }
}

// Enregistre dans le fichier de pause les tests restants des modèles `models` du run. Un run déjà en pause avant
// celui-ci est conservé en les réunissant si les réglages et le juge sont les mêmes (le fichier n'en porte qu'un jeu).
const sameSettings = (a: Pick<PausedRun, 'options' | 'judgeModel'>, b: Pick<PausedRun, 'options' | 'judgeModel'>) =>
  a.judgeModel === b.judgeModel
  && (['temperature', 'num_ctx', 'num_predict', 'seed'] as const).every((k) => a.options?.[k] === b.options?.[k]);

function savePaused(run: ActiveRun, models: string[]): PausedRun {
  const previous = run.previousPaused && sameSettings(run.previousPaused, run) ? run.previousPaused : null;
  const plan: Record<string, string[]> = { ...previous?.plan };
  let total = previous?.total ?? 0;
  for (const model of models) {
    const ids = run.plan[model] ?? [];
    total += ids.length;
    const left = ids.filter((id) => !planDone(run, model, id));
    if (left.length) plan[model] = [...new Set([...(plan[model] ?? []), ...left])];
  }
  // réponses gardées dans les fichiers de run, que le juge n'a pas eu le temps de noter : à faire à la reprise
  const judgeRuns = new Set([...(previous?.judge_runs ?? []), ...run.judgeRuns]);
  if (run.pausedWhole && run.toJudge.size) judgeRuns.add(run.runId);
  const remaining = Object.values(plan).reduce((n, ids) => n + ids.length, 0);
  const paused: PausedRun = { plan, options: run.options, judgeModel: run.judgeModel, paused_at: new Date().toISOString(),
    run_id: run.runId, ...(judgeRuns.size ? { judge_runs: [...judgeRuns] } : {}), remaining, total };
  if (remaining || judgeRuns.size) {
    mkdirSync(fileURLToPath(new URL('../../.data/', import.meta.url)), { recursive: true });
    writeFileSync(PAUSED_RUN_PATH, JSON.stringify(paused, null, 2) + '\n', 'utf-8');
  } else if (getPausedRun()?.run_id === run.runId) {
    clearPausedRun(); // le modèle a fini pendant sa mise en pause : plus rien à reprendre
  }
  return paused;
}

const pausedModels = (run: ActiveRun) => [...run.stopped].filter(([, action]) => action === 'pause').map(([model]) => model);

// Note les tests restants puis arrête le script. null : aucun run suivi par ce serveur (rien à reprendre)
export async function pauseBenchmark(): Promise<PausedRun | null> {
  const run = activeRun;
  if (!run) return null;
  run.pausedWhole = true;
  // sans les modèles retirés du run : la reprise ne doit pas les ramener
  const paused = savePaused(run, Object.keys(run.plan).filter((model) => run.stopped.get(model) !== 'cancel'));
  await stopBenchmark();
  return paused;
}

// Arrête UN modèle du run, en cours ou en attente ; les autres continuent. « cancel » : ses tests restants sont
// abandonnés ; « pause » : ils sont notés, à reprendre plus tard comme un run en pause. Dans les deux cas, les tests
// déjà passés sont gardés. La commande part sur l'entrée standard du script (voir benchmark_tool/lib/control.py).
export type StopAction = 'cancel' | 'pause';
export type StopModelResult = { paused: PausedRun | null } | { refused: 'untracked' | 'unknown' | 'finished' | 'paused-other' };

export function stopBenchmarkModel(model: string, action: StopAction): StopModelResult {
  const run = activeRun;
  if (!run || run.pausedWhole || !run.proc.stdin?.writable) return { refused: 'untracked' };
  if (!Object.hasOwn(run.plan, model)) return { refused: 'unknown' };
  if (run.finished.has(model) || run.stopped.has(model)) return { refused: 'finished' };
  // un seul fichier de pause, donc un seul jeu de réglages : ne pas effacer un autre run en pause
  if (action === 'pause' && run.previousPaused && !sameSettings(run.previousPaused, run)) return { refused: 'paused-other' };
  run.stopped.set(model, action);
  run.proc.stdin.write(JSON.stringify({ stop: model, action }) + '\n');
  // noté tout de suite (le serveur peut s'arrêter), puis corrigé à l'événement model_stopped, une fois le compte exact
  return { paused: action === 'pause' ? savePaused(run, pausedModels(run)) : null };
}

export function runBenchmarkStream(params: BenchmarkRunRequest): LogEmitter {
  mkdirSync(RESULTS_DIR, { recursive: true });
  const runId = `run_${new Date().toISOString().replace(/[:.]/g, '-')}`;
  const outputPath = join(RESULTS_DIR, `${runId}.json`);

  const args = [BENCHMARK_SCRIPT, '--stream-json', '--quiet', '--control-stdin', '--output', outputPath];

  if (params.judgeRuns?.length) args.push('--judge-runs', ...params.judgeRuns);
  if (params.rejudge) args.push('--rejudge');

  if (params.plan) {
    // un seul argument JSON (spawn sans shell : pas d'interprétation des caractères spéciaux)
    args.push('--plan', JSON.stringify(params.plan));
  } else if (params.models.length) {
    args.push('--models', ...params.models);
    if (params.testIds.length > 0) {
      args.push('--tests', params.testIds.join(','));
    }
  }
  // options de génération (absentes → défauts de lib/config.py côté Python) ; null → « model »
  if (params.options) {
    const { temperature, num_ctx, num_predict, seed } = params.options;
    args.push('--temperature', temperature == null ? 'model' : String(temperature));
    args.push('--num-ctx', num_ctx == null ? 'model' : String(num_ctx));
    args.push('--num-predict', String(num_predict));
    if (seed !== undefined) args.push('--seed', seed == null ? 'model' : String(seed));
  }
  if (params.judgeModel) {
    args.push('--judge', params.judgeModel);
  } else {
    args.push('--no-judge');
  }

  const proc = spawn(PYTHON_BIN, args, { env: pythonEnv() });
  proc.stdin.on('error', () => {}); // commande envoyée à un script qui vient de se terminer : sans effet
  const tracked: ActiveRun | null = params.plan || params.judgeRuns?.length
    ? { runId, proc, plan: params.plan ?? {}, options: params.options, judgeModel: params.judgeModel, done: new Set(), skipped: new Set(),
        finished: new Set(), stopped: new Map(), toJudge: new Set(),
        judgeRuns: new Set(params.judgeRuns), previousPaused: getPausedRun(), pausedWhole: false }
    : null;
  activeRun = tracked;
  const listeners: Array<(line: string) => void> = [];
  const closeListeners: Array<() => void> = [];

  // un morceau lu peut couper un événement en deux (un test_result avec une longue réponse) : la fin incomplète
  // attend le morceau suivant, sinon l'événement était perdu (JSON illisible)
  let rest = '';
  const emit = (buf: Buffer) => {
    const parts = (rest + buf.toString('utf8')).split(/\r?\n/);
    rest = parts.pop() ?? '';
    parts.filter(Boolean).forEach((line) => listeners.forEach((cb) => cb(line)));
  };

  // tests terminés ou écartés : ce qui ne sera pas à repasser après une pause
  const track = (line: string) => {
    if (!tracked) return;
    try {
      const e = JSON.parse(line);
      if (e.event === 'test_result') {
        // les deux formes : le plan dit « id » (seed du run) ou « id@seed » (répétition)
        tracked.done.add(`${e.model}\t${e.test_id}`);
        if (e.options?.seed != null) tracked.done.add(`${e.model}\t${e.test_id}@${e.options.seed}`);
        if (e.judge_pending) tracked.toJudge.add(`${e.model}\t${e.test_id}@${e.options?.seed}`);
      } else if (e.event === 'test_judged' && !e.run_id) {
        if (!e.judge_pending) tracked.toJudge.delete(`${e.model}\t${e.test_id}@${e.options?.seed}`);
      } else if (e.event === 'run_judged') {
        tracked.judgeRuns.delete(e.run_id);
      } else if (e.event === 'tests_skipped') for (const id of e.test_ids ?? []) tracked.skipped.add(`${e.model}\t${id}`);
      else if (e.event === 'error' && e.model && /introuvable/.test(e.message ?? '')) {
        for (const id of tracked.plan[e.model] ?? []) tracked.done.add(`${e.model}\t${id}`); // modèle supprimé
        tracked.finished.add(e.model);
      } else if (e.event === 'model_done' || e.event === 'model_stopped') {
        tracked.finished.add(e.model);
        if (tracked.stopped.get(e.model) === 'pause' && !tracked.pausedWhole) savePaused(tracked, pausedModels(tracked));
      }
    } catch {
      // ligne non JSON : ignorée
    }
  };
  listeners.push(track);

  proc.stdout.on('data', emit);
  proc.stderr.on('data', (chunk) => {
    const message = chunk.toString('utf8').trim();
    if (message) {
      const line = JSON.stringify({ event: 'error', model: null, message });
      listeners.forEach((cb) => cb(line));
    }
  });
  proc.on('close', () => {
    if (rest) listeners.forEach((cb) => cb(rest)); // dernière ligne sans retour à la ligne
    rest = '';
    if (activeRun === tracked) activeRun = null;
    closeListeners.forEach((cb) => cb());
  });

  return {
    runId,
    onLine: (cb) => listeners.push(cb),
    onClose: (cb) => closeListeners.push(cb),
    stop: () => proc.kill(),
  };
}
