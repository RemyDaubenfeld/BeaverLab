import { getProvider, publicProvider } from '../../../services/settings.service';
import { getLlamacppConfig, getOpenaiConfig, readContainer } from '../../../services/providers.service';
import { tuningMarks } from '../../../services/presetTuningRecords.service';
import { EDITABLE_KEYS, getLastSync, readPresetsFile } from '../../../services/llamacppPresets.service';

// Configuration d'un fournisseur ajouté (onglet de Paramétrage). Ollama a la sienne : /api/ollama-config
// llama.cpp :
//   config       : ce que llama-server a chargé (version, presets en cours, conteneur et volumes)
//   presets_file : ce qu'il y a dans models.ini (peut différer de config tant que llama-server n'a pas redémarré)
//   tunings      : presets déjà passés au réglage automatique, et ce qui a changé depuis
// compatible OpenAI : config = version, modèles servis (capacités, contexte), conteneur — rien à modifier
export default defineEventHandler(async (event) => {
  const provider = getProvider(getRouterParam(event, 'id') ?? '');
  if (!provider) throw createError({ statusCode: 404, statusMessage: 'Fournisseur inconnu' });
  if (provider.type === 'openai') {
    return { provider: publicProvider(provider), config: await getOpenaiConfig(provider) };
  }
  const [config, info] = await Promise.all([
    getLlamacppConfig(provider),
    provider.container ? readContainer(provider.container) : Promise.resolve(null),
  ]);
  const presetsFile = info ? await readPresetsFile(provider, info).catch(() => null) : null;
  const tunings = presetsFile ? tuningMarks(provider.id, presetsFile.common, presetsFile.presets) : {};
  return { provider: publicProvider(provider), config, presets_file: presetsFile, tunings, last_sync: getLastSync(provider.id), editable_keys: EDITABLE_KEYS };
});
