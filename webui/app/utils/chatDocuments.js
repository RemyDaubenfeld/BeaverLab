// PDF et Word joints au chat (30/12), lus dans le navigateur (le document lui-même n'est envoyé nulle part) : leur TEXTE,
// et à la demande des IMAGES pour un modèle qui les lit — pages d'un PDF, images d'un Word. Bibliothèques chargées au premier document seulement : la page du chat n'en est pas alourdie.

const MAX_UNZIPPED_BYTES = 150 * 1024 * 1024 // contenu décompressé d'un .docx : une archive piégée grossit de milliers de fois

async function withPdf(bytes, action) {
  const [pdfjs, { default: workerUrl }] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ])
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
  // décodeurs des images de scans (JBIG2, JPEG 2000) et polices non incluses dans le PDF : servis par nuxt.config.ts
  const task = pdfjs.getDocument({ data: bytes, verbosity: 0, wasmUrl: '/pdfjs/wasm/', standardFontDataUrl: '/pdfjs/standard_fonts/', cMapUrl: '/pdfjs/cmaps/' })
  try {
    let pdf
    try {
      pdf = await task.promise
    } catch (e) {
      throw new Error(e?.name === 'PasswordException' ? 'est protégé par un mot de passe' : 'est un PDF illisible ou abîmé')
    }
    return await action(pdf)
  } finally {
    await task.destroy()
  }
}

/** { text, pages } d'un PDF ; text vide : un scan. `maxChars` : au-delà, inutile de lire la suite, il sera refusé. */
export function readPdf(bytes, maxChars) {
  return withPdf(bytes, async (pdf) => {
    const pages = []
    let length = 0
    for (let n = 1; n <= pdf.numPages && length <= maxChars; n++) {
      const page = await pdf.getPage(n)
      const { items } = await page.getTextContent()
      const text = items.map((i) => (i.str ?? '') + (i.hasEOL ? '\n' : '')).join('').replaceAll('\0', '').replace(/[ \t]+\n/g, '\n').trim()
      page.cleanup()
      length += text.length
      if (text) pages.push(pdf.numPages > 1 ? `[Page ${n}]\n${text}` : text)
    }
    return { text: pages.join('\n\n'), pages: pdf.numPages }
  })
}

/** Pages d'un PDF → fichiers image, assez grands pour prepareImage() (qui les ramène à la taille du chat). */
export function pdfPageImages(bytes, numbers) {
  return withPdf(bytes, async (pdf) => {
    const images = []
    for (const n of numbers) {
      const page = await pdf.getPage(n)
      const size = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: 1536 / Math.max(size.width, size.height) })
      const canvas = document.createElement('canvas')
      canvas.width = Math.floor(viewport.width)
      canvas.height = Math.floor(viewport.height)
      await page.render({ canvas, viewport }).promise
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92))
      images.push(new File([blob], `page ${n}`, { type: 'image/jpeg' }))
      page.cleanup()
    }
    return images
  })
}

/** « 1-3, 7 » → [1, 2, 3, 7] ; null si c'est illisible ou hors du document. */
export function parsePages(text, count) {
  const numbers = new Set()
  for (const part of text.split(/[,;]/)) {
    const m = /^\s*(\d{1,5})(?:\s*-\s*(\d{1,5}))?\s*$/.exec(part)
    if (!m) return null
    const [from, to] = [+m[1], +(m[2] ?? m[1])]
    if (from < 1 || to > count || from > to) return null
    for (let n = from; n <= to; n++) numbers.add(n)
  }
  return [...numbers].sort((a, b) => a - b)
}

const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'

// images d'un .docx que le navigateur sait ouvrir (pas les dessins vectoriels EMF et WMF de Word)
const PICTURE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' }

/** { text, pictures } d'un .docx (archive ZIP de fichiers XML) : titres en « # », listes en « - », tableaux en lignes « | a | b | » ;
 *  images dans l'ordre du document. */
export async function readDocx(bytes) {
  const { unzip } = await import('fflate')
  let size = 0
  const files = await new Promise((resolve, reject) => {
    unzip(bytes, {
      filter: ({ name, originalSize }) => {
        if (!/^word\/(document\.xml|_rels\/document\.xml\.rels|media\/[^/]+)$/.test(name)) return false
        size += originalSize
        return size <= MAX_UNZIPPED_BYTES
      },
    }, (error, result) => (error ? reject(new Error('est une archive illisible ou abîmée')) : resolve(result)))
  })
  if (size > MAX_UNZIPPED_BYTES) throw new Error('est trop gros une fois décompressé')
  const xml = files['word/document.xml']
  if (!xml) throw new Error('n\'est pas un document Word (.docx) : enregistre-le en .docx, .csv ou .txt')
  const body = new DOMParser().parseFromString(new TextDecoder().decode(xml), 'application/xml').getElementsByTagNameNS(W, 'body')[0]
  if (!body) throw new Error('est un document Word illisible')

  const is = (node, name) => node.namespaceURI === W && node.localName === name
  const inline = (node) => {
    let text = ''
    for (const child of node.children) {
      if (is(child, 't')) text += child.textContent
      else if (is(child, 'tab')) text += '\t'
      else if (is(child, 'br') || is(child, 'cr')) text += '\n'
      else if (is(child, 'noBreakHyphen')) text += '-'
      // pPr, rPr : mise en forme ; Fallback : copie d'une zone de texte pour les anciens Word, déjà lue dans Choice
      else if (!is(child, 'pPr') && !is(child, 'rPr') && child.localName !== 'Fallback') text += inline(child)
    }
    return text
  }
  const paragraph = (p) => {
    const text = inline(p).trim()
    if (!text) return ''
    const props = [...p.children].find((c) => is(c, 'pPr'))
    const style = props?.getElementsByTagNameNS(W, 'pStyle')[0]?.getAttributeNS(W, 'val') ?? ''
    // identifiant du style : « Heading2 », ou « Titre2 » dans un Word français
    const level = /^(?:heading|titre)\s?([1-6])$/i.exec(style)?.[1]
    if (level) return `${'#'.repeat(+level)} ${text}`
    return props?.getElementsByTagNameNS(W, 'numPr').length || /^list/i.test(style) ? `- ${text}` : text
  }
  const blocks = (node) => [...node.children].flatMap((child) => {
    if (is(child, 'p')) return [paragraph(child)]
    if (is(child, 'tbl')) {
      const rows = [...child.children].filter((r) => is(r, 'tr')).map((r) => `| ${[...r.children].filter((c) => is(c, 'tc'))
        .map((c) => blocks(c).filter(Boolean).join(' ').replace(/\s*\n\s*/g, ' ').replaceAll('|', '\\|')).join(' | ')} |`)
      return [rows.join('\n')]
    }
    return child.namespaceURI === W && ['sdt', 'sdtContent', 'ins'].includes(child.localName) ? blocks(child) : []
  })
  const text = blocks(body).filter(Boolean).join('\n\n').replace(/^(- .*)\n\n(?=- )/gm, '$1\n')

  // <a:blip r:embed="rId5"> dans le texte → « rId5 = media/image1.png » dans le fichier des relations
  const rels = files['word/_rels/document.xml.rels']
  const targets = new Map(rels ? [...new DOMParser().parseFromString(new TextDecoder().decode(rels), 'application/xml').getElementsByTagName('Relationship')]
    .map((r) => [r.getAttribute('Id'), r.getAttribute('Target')]) : [])
  const used = new Set([...body.getElementsByTagNameNS('*', 'blip')].map((b) => targets.get(b.getAttributeNS(R, 'embed'))))
  const pictures = [...used].flatMap((target) => {
    const type = PICTURE_TYPES[target?.split('.').pop().toLowerCase()]
    const data = files[`word/${target}`]
    return type && data ? [new File([data], 'image', { type })] : []
  }).map((file, i) => new File([file], `image ${i + 1}`, { type: file.type }))
  return { text, pictures }
}
