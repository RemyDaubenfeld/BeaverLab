import { getProvider } from '../../../../../services/settings.service';
import { prepareTuning } from '../../../../../services/presetTuning.service';

// Réglage automatique d'un preset MoE : cherche le meilleur couple n-cpu-moe / ubatch-size par des essais réels
// (10 à 30 min). Flux NDJSON : start, trial_start, trial, done, error (TuningEvent). Rien n'est écrit dans
// models.ini : c'est le rôle de tune/apply. Couper la connexion arrête le réglage.
export default defineEventHandler(async (event) => {
  const provider = getProvider(getRouterParam(event, 'id') ?? '');
  if (provider?.type !== 'llamacpp') throw createError({ statusCode: 404, statusMessage: 'Fournisseur llama.cpp inconnu' });
  const preset = decodeURIComponent(getRouterParam(event, 'preset') ?? '');

  // écoute de la RÉPONSE, pas de la requête (voir benchmark/run.post.ts)
  const controller = new AbortController();
  const res = event.node.res;
  res.on('close', () => { if (!res.writableFinished) controller.abort(); });

  const run = await prepareTuning(provider, preset, controller.signal);
  setResponseHeader(event, 'Content-Type', 'application/x-ndjson');
  setResponseHeader(event, 'Cache-Control', 'no-cache');
  await run((e) => { if (!res.destroyed) res.write(JSON.stringify(e) + '\n'); });
  if (!res.destroyed) res.end();
});
