// Images jointes au chat : préparation dans le navigateur, avant l'envoi au serveur (chatImages.service.ts).

export const MAX_CHAT_IMAGES = 8 // par message ; même limite côté serveur
// Plus grand côté après réduction. Un modèle découpe l'image en carrés d'environ 32 px : 1536 px ≈ 1 300 à 1 700 tokens,
// une capture d'écran y reste lisible ; une photo de téléphone entière en ferait 11 000, plus que le contexte.
const MAX_SIDE = 1536

/** Tokens d'une image, pour la jauge de contexte. Gemma la réduit à 280 tokens au plus (réglage par défaut des moteurs) ;
 *  les autres, dont Qwen : un token par carré de 32 px, estimation haute. */
export const imageTokens = ({ width, height }, model = '') => {
  const tokens = Math.ceil((width * height) / 1024)
  return /gemma/i.test(model ?? '') ? Math.min(280, tokens) : tokens
}

/** Fichier image → { data: base64, url: aperçu, width, height, name }. PNG ou JPEG gardé tel quel s'il est assez petit ;
 *  sinon redessiné (réduit, ou converti : WebP, AVIF… que les moteurs ne lisent pas tous). */
export async function prepareImage(file) {
  let bitmap
  try {
    bitmap = await createImageBitmap(file) // applique aussi l'orientation des photos
  } catch {
    throw new Error(`« ${file.name || 'image'} » n'est pas une image lisible par le navigateur`)
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  let blob = file
  if (scale < 1 || !['image/png', 'image/jpeg'].includes(file.type)) {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    // photo → JPEG (léger) ; le reste (captures, dessins) → PNG, qui garde le texte net
    const type = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png'
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, width, height)
    blob = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.92))
  }
  bitmap.close()
  const url = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(new Error('Lecture de l\'image impossible'))
    reader.readAsDataURL(blob)
  })
  return { data: url.slice(url.indexOf(',') + 1), url, width, height, name: file.name || 'image collée' }
}
