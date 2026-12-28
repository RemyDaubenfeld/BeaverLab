import { getProvider, getSettings } from '../../services/settings.service';
import { providerModelList } from '../../services/providerModels.service';

// Modèles testables de l'onglet Tests : ceux du FOURNISSEUR GLOBAL seulement (choix de l'utilisateur, 18/12 ;
// on change de fournisseur dans Paramétrage → Général). Ollama global : `groups` vide, la liste vient de
// /api/model. Le juge, lui, reste toujours choisi parmi les modèles d'Ollama.
// → { global: 'ollama' | id, global_name, groups: [{ provider, provider_name, models: [{ name, preset, ollama_model, capabilities, … }], error? }] }
export default defineEventHandler(async () => {
  const id = getSettings().global_provider;
  const provider = id ? getProvider(id) : undefined;
  if (!provider) return { global: 'ollama', global_name: 'Ollama', groups: [] };
  const base = { global: provider.id, global_name: provider.name };
  try {
    return { ...base, groups: [{ provider: provider.id, provider_name: provider.name, models: await providerModelList(provider) }] };
  } catch {
    return { ...base, groups: [{ provider: provider.id, provider_name: provider.name, models: [], error: `${provider.name} ne répond pas` }] };
  }
});
