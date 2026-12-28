import { updateOllamaEnv } from '../services/ollamaConfig.service';

// Modifie ollama.env (variables d'Ollama) : PUT { changes: { NOM: valeur | null } } — null = variable retirée.
// Appliqué seulement après POST /api/ollama-config/apply (recrée le conteneur)
export default defineEventHandler(async (event) => {
  const { changes } = await readBody(event);
  if (!changes || typeof changes !== 'object') throw createError({ statusCode: 400, statusMessage: 'Modifications attendues' });
  await updateOllamaEnv(changes);
  return { ok: true };
});
