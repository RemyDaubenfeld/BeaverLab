import { getProvider } from '../../../../services/settings.service';
import { readContainer } from '../../../../services/providers.service';
import { updatePreset } from '../../../../services/llamacppPresets.service';

// Modifie les réglages d'un preset dans models.ini : PUT { changes: { "n-cpu-moe": "40", "ctx-size": null } }
// (null = retirer la clé, le preset reprend la valeur de [*]). Effectif au prochain redémarrage de llama-server.
export default defineEventHandler(async (event) => {
  const provider = getProvider(getRouterParam(event, 'id') ?? '');
  if (provider?.type !== 'llamacpp' || !provider.container) throw createError({ statusCode: 404, statusMessage: 'Fournisseur llama.cpp inconnu ou sans conteneur' });
  const { changes } = await readBody(event);
  if (!changes || typeof changes !== 'object') throw createError({ statusCode: 400, statusMessage: 'Paramètre « changes » requis' });
  const info = await readContainer(provider.container);
  if (!info) throw createError({ statusCode: 409, statusMessage: `Conteneur « ${provider.container} » introuvable` });
  await updatePreset(provider, info, decodeURIComponent(getRouterParam(event, 'preset') ?? ''), changes);
  return { ok: true };
});
