import { applyStrataEnv, requireStrata } from '../../../../services/strata.service';
import { isBenchmarkRunning } from '../../../../services/benchmark.service';

// Recrée le conteneur de Strata pour appliquer strata.env (son modèle est déchargé, ~20 s de démarrage) :
// refusé pendant un benchmark, qui perdrait son test en cours
export default defineEventHandler(async (event) => {
  const provider = await requireStrata(getRouterParam(event, 'id'));
  if (await isBenchmarkRunning()) {
    throw createError({ statusCode: 409, statusMessage: 'Un benchmark est en cours : attendre sa fin (ou le mettre en pause) avant de redémarrer Strata' });
  }
  await applyStrataEnv(provider);
  return { ok: true };
});
