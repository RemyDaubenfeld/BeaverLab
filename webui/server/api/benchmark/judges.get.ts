import { getModelsList } from '../../services/ollama.service';
import { benchmarkLlamacppProvider } from '../../services/benchmark.service';
import { providerModelList } from '../../services/providerModels.service';

// Modèles utilisables comme juge : ceux d'Ollama et les presets du fournisseur llama.cpp, quel que soit le fournisseur
// global. Il note après les tests, avec la carte graphique pour lui : un gros MoE convient.
// → [{ provider_name, models: [nom] }] ; nom d'un preset : « llama.cpp/<preset> », comme dans les résultats
export default defineEventHandler(async () => {
  const provider = benchmarkLlamacppProvider();
  const [ollama, presets] = await Promise.all([
    getModelsList().then((list) => list.filter((m) => m.capabilities?.includes('completion')).map((m) => m.name)).catch(() => []),
    provider ? providerModelList(provider).then((list) => list.filter((m) => m.capabilities.includes('completion')).map((m) => m.name)).catch(() => []) : [],
  ]);
  return [
    { provider_name: 'Ollama', models: ollama },
    ...(provider ? [{ provider_name: provider.name, models: presets }] : []),
  ].filter((g) => g.models.length);
});
