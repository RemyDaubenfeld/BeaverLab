import { getProvider, getSettings, saveSettings, validateCloudModels } from '../../../services/settings.service';

// Modèles proposés par un SERVICE EN LIGNE et leurs capacités déclarées (onglet du fournisseur) :
//   PUT { models: [{ id, capabilities: ['tools', 'vision'] }] } → { models }
// Liste vide = tous les modèles de /models, en texte seul. Enregistré à part du formulaire de l'onglet Général, qui ne
// connaît pas ces choix (validateProviders les garde quand il ne les envoie pas).
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? '';
  const provider = getProvider(id);
  if (!provider) throw createError({ statusCode: 404, statusMessage: 'Fournisseur inconnu' });
  if (!provider.cloud) throw createError({ statusCode: 400, statusMessage: 'Réservé aux services en ligne' });
  const { models: raw } = await readBody(event);
  const models = validateCloudModels(raw ?? null, undefined, provider.name);
  const settings = getSettings();
  saveSettings({ ...settings, providers: (settings.providers ?? []).map((p) => (p.id === id ? { ...p, models } : p)) });
  return { models };
});
