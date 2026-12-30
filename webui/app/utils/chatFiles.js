// Fichiers texte joints au chat (30/12). Leur contenu est gardé dans le message (`files: [{ name, text }]`) et envoyé au
// modèle devant la question, chacun dans un bloc de code : aucun moteur n'a de format commun pour une pièce jointe.

export const MAX_CHAT_FILES = 10 // par message ; mêmes limites côté serveur (validateConversation)
export const MAX_FILE_CHARS = 200_000 // ~57 000 tokens : au-delà, plus aucun contexte d'ici ne suit

/** Fichier → { name, text }. Refuse ce qui n'est pas du texte (PDF, Word, archive…), en disant pourquoi. */
export async function readTextFile(file) {
  const name = file.name || 'fichier.txt'
  if (file.size > MAX_FILE_CHARS * 4) throw new Error(`« ${name} » est trop gros (${Math.round(file.size / 1024)} Ko)`)
  const bytes = new Uint8Array(await file.arrayBuffer())
  const start = String.fromCharCode(...bytes.subarray(0, 4))
  if (start === '%PDF') throw new Error(`« ${name} » est un PDF : seul le texte brut est lu, copie son texte dans le message`)
  if (bytes.includes(0) || start.startsWith('PK\x03\x04')) throw new Error(`« ${name} » n'est pas un fichier texte`)
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes) // vieux fichiers Windows : accents corrects
  }
  if (!text.trim()) throw new Error(`« ${name} » est vide`)
  if (text.length > MAX_FILE_CHARS) throw new Error(`« ${name} » est trop long (${text.length.toLocaleString('fr-FR')} caractères, ${MAX_FILE_CHARS.toLocaleString('fr-FR')} au plus)`)
  return { name, text: text.replace(/\r\n?/g, '\n') }
}

// clôture plus longue que toutes celles du fichier : un Markdown joint, avec ses propres blocs, ne la ferme pas
const fence = (text) => '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)))

/** Texte d'un message tel que le modèle le reçoit : les fichiers, puis la question. */
export function messageText({ content, files }) {
  if (!files?.length) return content
  const blocks = files.map(({ name, text }) => {
    const mark = fence(text)
    return `Fichier « ${name} » :\n${mark}\n${text.replace(/\n$/, '')}\n${mark}`
  })
  return [...blocks, content].filter(Boolean).join('\n\n')
}
