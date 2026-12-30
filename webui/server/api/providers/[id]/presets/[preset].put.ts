import { getProvider } from '../../../../services/settings.service';
import { readContainer } from '../../../../services/providers.service';
import { setPresetImages, updatePreset } from '../../../../services/llamacppPresets.service';

// Modifie les réglages d'un preset dans models.ini : PUT { changes: { "n-cpu-moe": "40", "ctx-size": null } }
// (null = retirer la clé, le preset reprend la valeur de [*]) ; { images: true } charge le projecteur d'images. Effectif au prochain redémarrage de llama-server.
export default defineEventHandler(async (event) => {
  const provider = getProvider(getRouterParam(event, 'id') ?? '');
  if (provider?.type !== 'llamacpp' || !provider.container) throw createError({ statusCode: 404, statusMessage: 'Fournisseur llama.cpp inconnu ou sans conteneur' });
  const { changes = {}, images } = await readBody(event);
  if (!changes || typeof changes !== 'object') throw createError({ statusCode: 400, statusMessage: 'Paramètre « changes » requis' });
  const info = await readContainer(provider.container);
  if (!info) throw createError({ statusCode: 409, statusMessage: `Conteneur « ${provider.container} » introuvable` });
  const preset = decodeURIComponent(getRouterParam(event, 'preset') ?? '');
  if (Object.keys(changes).length) await updatePreset(provider, info, preset, changes);
  if (typeof images === 'boolean') await setPresetImages(provider, info, preset, images);
  return { ok: true };
});
