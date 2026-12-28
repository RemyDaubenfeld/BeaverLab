import { requireStrata, useStrataModel } from '../../../../services/strata.service';
import { isBenchmarkRunning } from '../../../../services/benchmark.service';

// Passe Strata sur une autre variante du catalogue : POST { family, model } → strata.env + recréation du conteneur.
// Strata télécharge ce qui manque à son démarrage (de quelques Go à plus de 40 Go).
export default defineEventHandler(async (event) => {
  const provider = await requireStrata(getRouterParam(event, 'id'));
  if (await isBenchmarkRunning()) {
    throw createError({ statusCode: 409, statusMessage: 'Un benchmark est en cours : attendre sa fin avant de changer de modèle' });
  }
  const { family, model } = await readBody(event);
  await useStrataModel(provider, family, model);
  return { ok: true };
});
