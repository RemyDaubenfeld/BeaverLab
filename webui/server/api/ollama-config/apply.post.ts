import { applyOllamaEnv } from '../../services/ollamaConfig.service';
import { isBenchmarkRunning } from '../../services/benchmark.service';

// Recrée le conteneur d'Ollama (docker compose up --force-recreate) pour appliquer ollama.env.
// Les modèles chargés sont déchargés : refusé pendant un benchmark, qui perdrait son test en cours.
export default defineEventHandler(async () => {
  if (await isBenchmarkRunning()) {
    throw createError({ statusCode: 409, statusMessage: 'Un benchmark est en cours : attendre sa fin (ou le mettre en pause) avant de redémarrer Ollama' });
  }
  await applyOllamaEnv();
  return { ok: true };
});
