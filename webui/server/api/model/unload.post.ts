import { unloadModel } from '../../services/ollama.service';
import { getProvider } from '../../services/settings.service';
import { unloadProviderModel } from '../../services/providers.service';

// { name, provider? } — provider absent ou 'ollama' = Ollama, sinon id d'un fournisseur ajouté
export default defineEventHandler(async (event) => {
  const { name, provider } = await readBody(event);

  if (!name || typeof name !== 'string') {
    throw createError({ statusCode: 400, statusMessage: 'Paramètre "name" requis' });
  }

  try {
    if (!provider || provider === 'ollama') {
      await unloadModel(name);
    } else {
      const p = typeof provider === 'string' ? getProvider(provider) : undefined;
      if (!p) throw createError({ statusCode: 404, statusMessage: 'Fournisseur inconnu' });
      await unloadProviderModel(p, name);
    }
    return { success: true };
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode === 404) throw error;
    console.error('Erreur lors du déchargement du modèle :', error);
    throw createError({ statusCode: 502, statusMessage: 'Échec du déchargement du modèle' });
  }
});
