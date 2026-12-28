import { getLoadedModels } from '../../services/ollama.service';
import { getSettings } from '../../services/settings.service';
import { listProviderLoaded } from '../../services/providers.service';

// Modèles en charge de tous les fournisseurs : Ollama (/api/ps, avec son expiration) + chaque fournisseur
// ajouté (partie 2 de l'étape 4bis). Un fournisseur injoignable n'empêche pas d'afficher les autres : il
// part dans `errors`.
export default defineEventHandler(async () => {
  const ollama = (await getLoadedModels()).map((m) => ({ ...m, provider: 'ollama', provider_name: 'Ollama', status: 'loaded' }));
  const errors: { provider: string, provider_name: string }[] = [];
  const others = await Promise.all((getSettings().providers ?? []).map((p) =>
    listProviderLoaded(p).catch(() => {
      errors.push({ provider: p.id, provider_name: p.name });
      return [];
    })));
  return { models: [...ollama, ...others.flat()], errors };
});
