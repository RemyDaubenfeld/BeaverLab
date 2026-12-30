// Export d'une conversation (30/12). Markdown : le fil affiché, à lire ou à partager. JSON : tout ce que la WebUI
// enregistre (variantes, réflexions, réglages, stats). Les images ne sont dans aucun des deux : seulement signalées.

const formatDate = (iso) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' })

export function conversationToMarkdown(conversation, thread) {
  const parts = [`# ${conversation.title}`, `*Conversation du ${formatDate(conversation.created_at)}, exportée de BeaverLab*`]
  if (conversation.system?.trim()) parts.push('## Prompt système', conversation.system.trim())
  for (const m of thread) {
    parts.push(m.role === 'user' ? '## Vous' : `## ${m.model ?? 'Modèle'}${m.provider_name ? ` (${m.provider_name})` : ''}`)
    if (m.images?.length) parts.push(`*[${m.images.length > 1 ? `${m.images.length} images jointes` : 'image jointe'}]*`)
    const text = messageText(m).trim()
    if (text) parts.push(text)
    if (m.error) parts.push(`*[Erreur : ${m.error}]*`)
  }
  return `${parts.join('\n\n')}\n`
}

/** Nom de fichier tiré du titre : lisible, sans caractère interdit sous Windows. */
export const exportName = (title, extension) =>
  `${title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[. ]+$/, '') || 'conversation'}.${extension}`

export function downloadText(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
