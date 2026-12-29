import { stopBenchmarkModel } from '../../services/benchmark.service';

// Arrête un seul modèle du run (en cours ou en attente) : { model, action: 'cancel' | 'pause' }. Le benchmark
// continue avec les suivants. Renvoie le run en pause mis à jour (action « pause »), sinon null.
const REFUSALS = {
  untracked: [409, 'Ce run n\'est pas suivi par le serveur (lancé avant un redémarrage de la WebUI) : il ne peut qu\'être arrêté en entier'],
  unknown: [404, 'Ce modèle ne fait pas partie du benchmark en cours'],
  finished: [409, 'Ce modèle est déjà terminé ou arrêté'],
  'paused-other': [409, 'Un autre benchmark est déjà en pause avec des réglages différents : le reprendre ou l\'abandonner d\'abord'],
} as const;

export default defineEventHandler(async (event) => {
  const body = await readBody<{ model?: unknown; action?: unknown }>(event);
  const { model, action } = body ?? {};
  if (typeof model !== 'string' || (action !== 'cancel' && action !== 'pause')) {
    throw createError({ statusCode: 400, statusMessage: 'Requête invalide' });
  }
  const result = stopBenchmarkModel(model, action);
  if ('refused' in result) {
    const [statusCode, message] = REFUSALS[result.refused];
    // accents : statusMessage part dans l'en-tête HTTP, message dans le corps JSON
    throw createError({ statusCode, statusMessage: message, message });
  }
  return result;
});
