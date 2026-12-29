import { getProvider } from '../../../../../../services/settings.service';
import { applyTuning } from '../../../../../../services/presetTuning.service';

// Écrit dans models.ini un couple mesuré par le dernier réglage automatique : POST { cpuMoe, ubatch }.
// Effectif au prochain redémarrage de llama-server (bouton de l'onglet).
export default defineEventHandler(async (event) => {
  const provider = getProvider(getRouterParam(event, 'id') ?? '');
  if (provider?.type !== 'llamacpp') throw createError({ statusCode: 404, statusMessage: 'Fournisseur llama.cpp inconnu' });
  const { cpuMoe, ubatch } = (await readBody(event)) ?? {};
  await applyTuning(provider, decodeURIComponent(getRouterParam(event, 'preset') ?? ''), { cpuMoe, ubatch });
  return { ok: true };
});
