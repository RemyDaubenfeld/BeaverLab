import { getProvider, publicProvider } from '../../../services/settings.service';
import { getLlamacppConfig, getOpenaiConfig, readContainer } from '../../../services/providers.service';
import { EDITABLE_KEYS, getLastSync, readPresetsFile } from '../../../services/llamacppPresets.service';

// Configuration d'un fournisseur ajouté (onglet de Paramétrage). Ollama a la sienne : /api/ollama-config
// llama.cpp :
//   config       : ce que llama-server a chargé (version, presets en cours, conteneur et volumes)
//   presets_file : ce qu'il y a dans models.ini (peut différer de config tant que llama-server n'a pas redémarré)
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
  return { provider: publicProvider(provider), config, presets_file: presetsFile, last_sync: getLastSync(provider.id), editable_keys: EDITABLE_KEYS };
});
