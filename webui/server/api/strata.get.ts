import { getSettings } from '../services/settings.service';
import { isStrataProvider } from '../services/strata.service';

// Fournisseurs Strata (page Modèles : le bouton « Modèles Strata » n'apparaît que s'il y en a un) → [{ id, name }]
export default defineEventHandler(async () => {
  const providers = getSettings().providers ?? [];
  const flags = await Promise.all(providers.map((p) => isStrataProvider(p)));
  return providers.filter((_, i) => flags[i]).map((p) => ({ id: p.id, name: p.name }));
});
