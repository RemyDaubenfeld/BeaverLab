import { getProvider } from '../../../services/settings.service';
import { syncPresets } from '../../../services/llamacppPresets.service';

// Met models.ini à jour d'après les modèles d'Ollama (un preset par modèle qui génère du texte)
export default defineEventHandler(async (event) => {
  const provider = getProvider(getRouterParam(event, 'id') ?? '');
  if (!provider || provider.type !== 'llamacpp') throw createError({ statusCode: 404, statusMessage: 'Fournisseur llama.cpp inconnu' });
  return syncPresets(provider);
});
