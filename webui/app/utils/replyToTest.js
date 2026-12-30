// « En faire un test » (chat → benchmark) : prépare le formulaire de « Gérer les tests » à partir d'une réponse.
// Un test du benchmark n'envoie qu'UN message, sans prompt système ni historique : `warnings` dit ce qui manque.
// Les critères de notation restent à écrire : seul l'utilisateur sait ce qui n'allait pas dans la réponse.

const slug = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ').trim().split(' ').slice(0, 5).join('_').slice(0, 40).replace(/_+$/, '')

/** `thread` : fil affiché ; `reply` : réponse du modèle dans ce fil. null si aucune question ne la précède. */
export function replyToTest(thread, reply) {
  const index = thread.findIndex((m) => m.id === reply.id)
  const question = thread[index - 1]
  if (question?.role !== 'user') return null
  const warnings = []
  if (index > 1) warnings.push('Cette question venait après d\'autres messages, que le benchmark n\'envoie pas : ajoute au prompt ce dont elle dépend.')
  if (reply.settings?.system?.trim()) warnings.push('La conversation avait un prompt système, que le benchmark n\'envoie pas : reprends dans le prompt les consignes utiles.')
  if (question.images?.length) warnings.push('La question avait des images, que ce formulaire ne reprend pas : place les fichiers dans benchmark_tool/assets/vision/ et choisis la catégorie Vision.')
  return {
    category: reply.content.includes('```') ? 'code' : 'chat',
    id: `chat_${slug(question.content) || 'test'}`,
    label: (question.content.trim() || question.files?.[0]?.name || '').replace(/\s+/g, ' ').slice(0, 60),
    prompt: messageText(question, false), // fichiers joints compris
    reply: reply.content,
    model: reply.model ?? '',
    warnings,
  }
}

/** Premier identifiant libre : `id`, sinon `id_2`, `id_3`… */
export function freeTestId(id, used) {
  let candidate = id
  for (let n = 2; used.includes(candidate); n++) candidate = `${id}_${n}`
  return candidate
}
