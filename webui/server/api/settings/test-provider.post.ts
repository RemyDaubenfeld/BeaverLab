import { getProvider, PROVIDER_TYPES, validateCloudUrl, validateServerUrl } from '../../services/settings.service';
import { probeProvider } from '../../services/providers.service';

// Teste un fournisseur (avant de l'enregistrer, ou l'état de ceux enregistrés) :
//   POST { type, url, api_key?, id?, cloud? } → { ok, version } ou { ok: false, message }
// cloud : service en ligne (type openai) — l'adresse garde son chemin (validateCloudUrl)
// Clé API : celle tapée dans le formulaire (api_key) ; sinon, pour un fournisseur déjà enregistré (id), la sienne —
// le navigateur ne la connaît pas, c'est donc le serveur qui la reprend.
export default defineEventHandler(async (event) => {
  const { type, url, api_key: apiKey, id, cloud: rawCloud } = await readBody(event);
  const cloud = type === 'openai' && rawCloud === true;
  if (type !== 'ollama' && !PROVIDER_TYPES.includes(type)) {
    throw createError({ statusCode: 400, statusMessage: 'Type de fournisseur inconnu' });
  }
  const key = typeof apiKey === 'string' && apiKey ? apiKey : (typeof id === 'string' ? getProvider(id)?.api_key : null);
  const address = cloud ? validateCloudUrl(url, 'du service') : validateServerUrl(url, 'du fournisseur', 'http://localhost:11435');
  return probeProvider(type, address, key, cloud);
});
