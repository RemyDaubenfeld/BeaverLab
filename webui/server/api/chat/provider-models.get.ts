import { getSettings } from '../../services/settings.service';
import { providerModelList } from '../../services/providerModels.service';

// Modèles des fournisseurs ajoutés, pour le choix du modèle du chat (ceux d'Ollama viennent de /api/model).
// Tous les fournisseurs (une ancienne conversation garde le sien) ; la page ne propose que ceux du global.
// → [{ provider, provider_name, type, models: [{ name, preset, ollama_model, capabilities, context, parameters }], error? }]
export default defineEventHandler(async () => {
  const providers = getSettings().providers ?? [];
  return Promise.all(providers.map(async (p) => {
    try {
      return { provider: p.id, provider_name: p.name, type: p.type, cloud: !!p.cloud, models: await providerModelList(p) };
    } catch {
      return { provider: p.id, provider_name: p.name, type: p.type, cloud: !!p.cloud, models: [], error: `${p.name} ne répond pas` };
    }
  }));
});
