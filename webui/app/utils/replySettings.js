import { NUMBER_FIELDS, CLOUD_OPTION_KEYS } from '#shared/chatOptions'

// Réglages gardés avec chaque réponse du chat, pour savoir ce qui a changé entre deux variantes. Fonctions pures.

/** Réglages envoyés au modèle : options fixées (null = valeur du modèle : pas gardée), réflexion, prompt système.
 *  `engine` : 'ollama', 'llamacpp', 'openai' ou 'cloud'. Sans ce qui ne change pas le texte (keep_alive). */
export function replySettings({ options, think, system }, engine) {
  const sent = Object.entries(options).filter(([key, value]) => value !== null && key !== 'keep_alive'
    && (engine === 'ollama' || key !== 'num_ctx') // ailleurs, le contexte est celui du serveur
    && (engine !== 'cloud' || CLOUD_OPTION_KEYS.includes(key)))
  return {
    options: JSON.parse(JSON.stringify(Object.fromEntries(sent))),
    think: think ?? null, // null = modèle sans réflexion
    system: system.trim(),
  }
}

const SYSTEM_PREVIEW = 300

/** Texte de l'infobulle : une ligne par réglage. */
export function describeReplySettings({ options, think, system }) {
  const fmt = (v) => (typeof v === 'number' ? v.toLocaleString('fr-FR', { maximumFractionDigits: 4, useGrouping: false }) : v)
  const lines = NUMBER_FIELDS.filter((f) => options[f.key] !== undefined).map((f) => `${f.label} : ${fmt(options[f.key])}`)
  if (options.stop?.length) lines.push(`Séquences d'arrêt : ${options.stop.map((s) => JSON.stringify(s)).join(', ')}`)
  if (options.format) lines.push(`Format : ${options.format === 'json' ? 'JSON' : 'schéma JSON'}`)
  if (!lines.length) lines.push('Aucun réglage modifié : valeurs du modèle')
  if (think !== null) lines.push(`Réflexion : ${think ? 'activée' : 'coupée'}`)
  const preview = system.length > SYSTEM_PREVIEW ? `${system.slice(0, SYSTEM_PREVIEW)}…` : system
  lines.push(`Prompt système : ${preview || 'celui du modèle'}`)
  return lines.join('\n')
}
