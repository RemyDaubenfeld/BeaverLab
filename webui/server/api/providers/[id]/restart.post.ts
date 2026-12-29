import { getProvider } from '../../../services/settings.service';
import { restartContainer } from '../../../services/llamacppPresets.service';
import { refuseDuringTuning } from '../../../services/presetTuning.service';

// Redémarre le conteneur du fournisseur : llama-server relit models.ini (le modèle chargé est déchargé)
export default defineEventHandler(async (event) => {
  const provider = getProvider(getRouterParam(event, 'id') ?? '');
  if (!provider?.container) throw createError({ statusCode: 404, statusMessage: 'Fournisseur inconnu ou sans conteneur' });
  refuseDuringTuning();
  try {
    await restartContainer(provider.container);
  } catch {
    throw createError({ statusCode: 502, statusMessage: `Échec du redémarrage de « ${provider.container} »` });
  }
  return { ok: true };
});
