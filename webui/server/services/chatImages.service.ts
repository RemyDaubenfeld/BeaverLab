import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// --- Images jointes au chat (30/12) ------------------------------------------------------------------
//
// Une image est un FICHIER de webui/.data/chat-images/<conversation>/, pas du base64 dans la conversation : celle-ci
// est réécrite en entier après chaque réponse, et deviendrait énorme. Le message ne garde que son identifiant
// (empreinte du contenu + extension : la même image jointe deux fois n'est stockée qu'une fois).
// PNG et JPEG seulement, les deux formats que lisent tous les moteurs ; la page convertit les autres et réduit les
// grandes images avant l'envoi (app/utils/chatImages.js). Le dossier part avec la conversation.

const IMAGES_DIR = fileURLToPath(new URL('../../.data/chat-images/', import.meta.url));
const CONVERSATION_RE = /^[\w-]{1,80}$/;
export const IMAGE_ID_RE = /^[0-9a-f]{32}\.(png|jpg)$/;
export const MAX_IMAGES = 8; // par message
const MAX_BYTES = 10 * 1024 * 1024;

const fail = (statusCode: number, statusMessage: string) => createError({ statusCode, statusMessage });

// identifiants vérifiés avant de servir de chemin (pas de « ../ »)
function folder(conversation: string): string {
  if (!CONVERSATION_RE.test(conversation)) throw fail(400, 'Identifiant de conversation invalide');
  return join(IMAGES_DIR, conversation);
}

/** Type d'après les premiers octets : ni le nom du fichier ni le type annoncé ne font foi. */
function extensionOf(bytes: Buffer): 'png' | 'jpg' | null {
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpg';
  return null;
}

export async function saveChatImage(conversation: string, data: unknown): Promise<string> {
  const dir = folder(conversation);
  if (typeof data !== 'string' || data.length > MAX_BYTES * 1.4) throw fail(400, 'Image absente ou trop lourde (10 Mo au plus)');
  const bytes = Buffer.from(data, 'base64');
  const extension = extensionOf(bytes);
  if (!extension) throw fail(400, 'Image illisible : PNG ou JPEG attendu');
  const id = `${createHash('sha256').update(bytes).digest('hex').slice(0, 32)}.${extension}`;
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, id), bytes);
  return id;
}

export async function readChatImage(conversation: string, id: string): Promise<Buffer> {
  const dir = folder(conversation);
  if (!IMAGE_ID_RE.test(id)) throw fail(400, 'Identifiant d\'image invalide');
  try {
    return await readFile(join(dir, id));
  } catch {
    throw fail(404, 'Image introuvable : elle a été supprimée du disque');
  }
}

export async function deleteChatImages(conversation: string): Promise<void> {
  await rm(folder(conversation), { recursive: true, force: true });
}

/** Identifiants des images d'un message : liste vérifiée, ou null si elle est invalide. */
export function imageIds(images: unknown): string[] | null {
  if (images == null) return [];
  if (!Array.isArray(images) || images.length > MAX_IMAGES) return null;
  // `label` : d'où vient l'image (« contrat.pdf, page 2 »)
  if (!images.every((i) => i?.label === undefined || (typeof i.label === 'string' && i.label.length <= 300))) return null;
  const ids = images.map((i) => (i as { id?: unknown } | null)?.id);
  return ids.every((id): id is string => typeof id === 'string' && IMAGE_ID_RE.test(id)) ? ids : null;
}

/** URL « data: » attendue par l'API OpenAI, à partir du base64 (un PNG commence toujours par « iVBOR »). */
export const imageDataUrl = (base64: string) => `data:image/${base64.startsWith('iVBOR') ? 'png' : 'jpeg'};base64,${base64}`;

/** Copie d'une requête sans les octets des images (vue « requête brute » : plusieurs Mo de texte illisible). */
export function withoutImageData<T>(payload: T): T {
  const short = (v: string) => (/^(data:image\/\w+;base64,|iVBOR|\/9j\/)/.test(v) && v.length > 1000
    ? `<image ${v.includes('iVBOR') ? 'PNG' : 'JPEG'}, ${Math.round(v.length * 0.75 / 1024)} Ko, base64 non affiché>` : v);
  const walk = (v: any): any => (Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? short(x) : walk(x)))
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'url' && typeof x === 'string' ? short(x) : walk(x)])) : v);
  return { ...(payload as any), messages: walk((payload as any).messages) };
}
