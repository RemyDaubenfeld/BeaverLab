import { getProvider } from '../../services/settings.service';
import { deleteLocalModel } from '../../services/llamacppPresets.service';

// Supprime un GGUF posé à la main dans le dossier /models d'un fournisseur llama.cpp (toutes ses parties) et son
// preset. Corps : { provider: <id>, file: <nom du fichier, 1re partie> }
export default defineEventHandler(async (event) => {
  const { provider: id, file } = await readBody<{ provider?: string, file?: string }>(event) ?? {};
  const provider = id ? getProvider(id) : undefined;
  if (!provider || provider.type !== 'llamacpp') throw createError({ statusCode: 404, statusMessage: 'Fournisseur llama.cpp inconnu' });
  if (!file || typeof file !== 'string') throw createError({ statusCode: 400, statusMessage: 'Fichier manquant' });
  return deleteLocalModel(provider, file);
});
