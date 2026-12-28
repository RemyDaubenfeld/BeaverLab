import type { ProviderSetting } from './settings.service';
import { openaiModels } from './providers.service';
import { benchmarkPresets, type BenchmarkPreset } from './llamacppPresets.service';

// Modèles d'un fournisseur ajouté, pour le choix du modèle du chat et l'onglet Tests du benchmark — même forme
// pour tous les types :
//   llama.cpp         : ses presets, nommés « llama.cpp/<preset> » (capacités de leur jumeau dans Ollama) ;
//   compatible OpenAI : les modèles de /v1/models, nommés « <id du fournisseur>/<modèle> » (capacités lues dans
//                       /props quand le serveur l'imite). Le préfixe dit au script Python à quel serveur parler
//                       (il relit adresse et clé dans les réglages) et garde les résultats de deux serveurs à part.
// `preset` = nom du modèle pour le serveur lui-même (celui envoyé dans les requêtes du chat).
export async function providerModelList(provider: ProviderSetting): Promise<BenchmarkPreset[]> {
  if (provider.type === 'openai') {
    return (await openaiModels(provider)).map((m) => ({
      name: `${provider.id}/${m.id}`,
      preset: m.id,
      ollama_model: null,
      capabilities: m.capabilities,
      context: m.context,
      parameters: m.parameters,
    }));
  }
  return benchmarkPresets(provider);
}
