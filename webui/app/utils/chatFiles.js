// Fichiers texte, PDF et Word joints au chat (30/12). Leur contenu est gardé dans le message (`files: [{ name, text }]`) et envoyé au
// modèle devant la question, chacun dans un bloc de code : aucun moteur n'a de format commun pour une pièce jointe.

export const MAX_CHAT_FILES = 10 // par message ; mêmes limites côté serveur (validateConversation)
const MAX_DOCUMENT_BYTES = 50 * 1024 * 1024 // PDF ou Word : surtout des images, dont seul le texte est gardé
export const MAX_FILE_CHARS = 200_000 // ~57 000 tokens : au-delà, plus aucun contexte d'ici ne suit

/** Fichier → { name, text }. PDF et .docx (chatDocuments.js) : en plus, de quoi en tirer des images — `pdf` (octets) et
 *  `pages`, ou `pictures` ; leur texte est vide si le document est un scan. Refuse les autres formats, en disant pourquoi. */
export async function readTextFile(file) {
  const name = file.name || 'fichier.txt'
  const read = (part) => part.arrayBuffer().then((buffer) => new Uint8Array(buffer), () => {
    throw new Error(`« ${name} » ne peut pas être lu (déplacé, supprimé ou dossier ?)`)
  })
  const start = String.fromCharCode(...await read(file.slice(0, 1024)))
  const isPdf = start.includes('%PDF-') // quelques octets peuvent précéder l'en-tête
  const isZip = start.startsWith('PK\x03\x04')
  if (file.size > (isPdf || isZip ? MAX_DOCUMENT_BYTES : MAX_FILE_CHARS * 4)) throw new Error(`« ${name} » est trop gros (${Math.round(file.size / 1024).toLocaleString('fr-FR')} Ko)`)
  const bytes = await read(file)
  let text
  let extra = {}
  if (isPdf || isZip) {
    try {
      if (isPdf) {
        const pdf = bytes.slice() // pdf.js prend possession des octets qu'il lit
        const { text: found, pages } = await readPdf(bytes, MAX_FILE_CHARS)
        text = found
        extra = { pdf, pages }
      } else {
        const { text: found, pictures } = await readDocx(bytes)
        text = found
        if (pictures.length) extra = { pictures }
      }
    } catch (e) {
      throw new Error(`« ${name} » ${e.message}`)
    }
  } else {
    if (bytes.includes(0)) throw new Error(`« ${name} » n'est pas un fichier texte, PDF ou Word (.docx)`)
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      text = new TextDecoder('windows-1252').decode(bytes) // vieux fichiers Windows : accents corrects
    }
  }
  if (!text.trim() && !extra.pdf && !extra.pictures) throw new Error(`« ${name} » est vide`)
  if (text.length > MAX_FILE_CHARS) throw new Error(`« ${name} » est trop long (${text.length.toLocaleString('fr-FR')} caractères, ${MAX_FILE_CHARS.toLocaleString('fr-FR')} au plus)`)
  return { name, text: text.trim() ? text.replace(/\r\n?/g, '\n') : '', ...extra }
}

// clôture plus longue que toutes celles du fichier : un Markdown joint, avec ses propres blocs, ne la ferme pas
const fence = (text) => '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)))

/** Texte d'un message tel que le modèle le reçoit : les fichiers, d'où viennent les images, puis la question.
 *  `withImages` : false quand les images ne sont pas envoyées (modèle qui ne les lit pas). */
export function messageText({ content, files, images }, withImages = true) {
  const labels = withImages && images?.some((i) => i.label)
    ? [`Images jointes, dans l'ordre : ${images.map((i, n) => `${n + 1}. ${i.label ?? 'image'}`).join(' ; ')}.`] : []
  if (!files?.length && !labels.length) return content
  const blocks = (files ?? []).map(({ name, text }) => {
    const mark = fence(text)
    return `Fichier « ${name} » :\n${mark}\n${text.replace(/\n$/, '')}\n${mark}`
  })
  return [...blocks, ...labels, content].filter(Boolean).join('\n\n')
}
