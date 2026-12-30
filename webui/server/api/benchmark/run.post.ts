import { MODEL_NAME_RE } from '#shared/modelName';
import { clearPausedRun, getPausedRun, isBenchmarkRunning, runBenchmarkStream } from '../../services/benchmark.service';
import { refuseDuringTuning } from '../../services/presetTuning.service';
import { refuseDuringArena } from '../../services/arenaQuestion.service';
import { syncLeaderboardFromRun } from '../../services/results.service';
import type { BenchmarkRunOptions, BenchmarkRunRequest } from '../../types/benchmark';

// Bornes des options : au-delà, la valeur est une erreur de saisie (et `spawn` reçoit des arguments
// sûrs : uniquement des nombres validés, jamais du texte libre)
function validateOptions(options: unknown): BenchmarkRunOptions | undefined {
  if (options == null) return undefined;
  const o = options as Record<string, unknown>;
  const inRange = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
  if (o.temperature !== null && !inRange(o.temperature, 0, 2)) {
    throw createError({ statusCode: 400, statusMessage: 'Température invalide (0 à 2, ou valeur du modèle)' });
  }
  if (o.num_ctx !== null && !(inRange(o.num_ctx, 512, 262144) && Number.isInteger(o.num_ctx))) {
    throw createError({ statusCode: 400, statusMessage: 'Contexte invalide (512 à 262144, ou valeur du modèle)' });
  }
  if (!(inRange(o.num_predict, 16, 32768) && Number.isInteger(o.num_predict))) {
    throw createError({ statusCode: 400, statusMessage: 'Tokens max invalides (16 à 32768)' });
  }
  if (o.seed !== undefined && o.seed !== null && !(inRange(o.seed, 0, 2147483647) && Number.isInteger(o.seed))) {
    throw createError({ statusCode: 400, statusMessage: 'Seed invalide (entier de 0 à 2147483647, ou aléatoire)' });
  }
  return { temperature: o.temperature as number | null, num_ctx: o.num_ctx as number | null, num_predict: o.num_predict as number,
    ...(o.seed !== undefined ? { seed: o.seed as number | null } : {}) };
}

// Plan de relance : { "<modèle>": ["<id de test>", …] } — noms et ids vérifiés (pas de texte arbitraire
// transmis à Python), au moins un test par modèle. Un id peut porter une seed (« code_fizzbuzz@43 » :
// répétition, voir get_tests_by_ids() dans benchmark.py)
function validatePlan(plan: unknown): Record<string, string[]> | undefined {
  if (plan == null) return undefined;
  const invalid = () => createError({ statusCode: 400, statusMessage: 'Plan de tests invalide' });
  if (typeof plan !== 'object' || Array.isArray(plan)) throw invalid();
  const entries = Object.entries(plan as Record<string, unknown>);
  if (!entries.length) throw invalid();
  for (const [model, ids] of entries) {
    if (!MODEL_NAME_RE.test(model)) throw invalid();
    if (!Array.isArray(ids) || !ids.length || !ids.every((id) => typeof id === 'string' && /^[\w-]+(@\d{1,10})?$/.test(id))) throw invalid();
  }
  return plan as Record<string, string[]>;
}

// Runs à noter : des noms de fichiers de results/, jamais un chemin
function validateJudgeRuns(runs: unknown): string[] | undefined {
  if (runs == null || (Array.isArray(runs) && !runs.length)) return undefined;
  if (!Array.isArray(runs) || !runs.every((id) => typeof id === 'string' && /^[\w][\w-]*$/.test(id))) {
    throw createError({ statusCode: 400, statusMessage: 'Runs à noter invalides' });
  }
  return runs as string[];
}

export default defineEventHandler(async (event) => {
  const body = await readBody<BenchmarkRunRequest>(event);

  // reprise d'un run en pause : plan, réglages et juge du run d'origine (fichier écrit par le serveur)
  const paused = body?.resume ? getPausedRun() : null;
  if (body?.resume) {
    if (!paused) throw createError({ statusCode: 404, statusMessage: 'Aucun benchmark en pause à reprendre' });
    Object.assign(body, { plan: paused.plan, options: paused.options, judgeModel: paused.judgeModel,
      judgeRuns: paused.judge_runs, rejudge: false });
    // tout était passé, il ne manquait que des notes
    if (!Object.keys(paused.plan).length) delete body.plan;
  }

  const plan = validatePlan(body?.plan);
  const judgeRuns = validateJudgeRuns(body?.judgeRuns);
  if (judgeRuns && !body.judgeModel) throw createError({ statusCode: 400, statusMessage: 'Aucun juge choisi' });
  if (body?.judgeModel != null && !(typeof body.judgeModel === 'string' && MODEL_NAME_RE.test(body.judgeModel))) {
    throw createError({ statusCode: 400, statusMessage: 'Nom de modèle juge invalide' });
  }
  if (!plan && !body?.models?.length && !judgeRuns) {
    throw createError({ statusCode: 400, statusMessage: 'Aucun modèle sélectionné' });
  }
  // validé AVANT d'ouvrir le flux NDJSON : une erreur 400 doit partir comme une réponse normale
  const options = validateOptions(body.options);
  // deux runs à la fois se partagent le GPU (chacun deux fois plus lent) et empêchent Ollama de décharger le modèle
  refuseDuringTuning();
  refuseDuringArena();
  if (await isBenchmarkRunning()) {
    throw createError({
      statusCode: 409,
      statusMessage: 'Un benchmark est déjà en cours (peut-être lancé avant un rechargement de la page) : attendre sa fin ou l\'arrêter avant d\'en lancer un autre',
    });
  }

  setResponseHeader(event, 'Content-Type', 'application/x-ndjson');
  setResponseHeader(event, 'Cache-Control', 'no-cache');

  // le run repris devient le run suivi : en cas de nouvelle pause, ses propres tests restants seront notés
  if (paused) clearPausedRun();

  const emitter = runBenchmarkStream({
    models: plan ? Object.keys(plan) : body.models ?? [],
    testIds: body.testIds ?? [],
    judgeModel: body.judgeModel ?? null,
    options,
    plan,
    judgeRuns,
    rejudge: body.rejudge === true,
  });

  emitter.onLine((line) => {
    event.node.res.write(line + '\n');
  });

  emitter.onClose(() => {
    // les runs notés d'abord, du plus ancien au plus récent, puis celui-ci ; la page ne relit le comparatif qu'à la
    // fin du flux, donc une fois la fusion écrite
    (async () => {
      for (const id of [...(judgeRuns ?? [])].sort().concat(emitter.runId)) await syncLeaderboardFromRun(id);
    })().catch((error) => {
      console.error('Erreur lors de la mise à jour du comparatif :', error);
    }).finally(() => event.node.res.end());
    // Le comparatif est persisté à part des fichiers de run (voir
    // results.service.ts) : même annulé en cours de route, si le run a eu le
    // temps d'écrire des résultats partiels, ils restent pris en compte.
  });
  // Annulation (le navigateur coupe la connexion) : écouter la RÉPONSE, pas la requête. `req` émet « close »
  // dès que son corps est lu (Node ≥ 16), donc avant même cet écouteur : le script n'était jamais arrêté.
  // `res` émet « close » à la coupure de la connexion, ou après la fin normale (writableFinished vaut alors true).
  event.node.res.on('close', () => {
    if (!event.node.res.writableFinished) emitter.stop();
  });

  return new Promise((resolve) => {
    event.node.res.on('finish', resolve);
  });
});
