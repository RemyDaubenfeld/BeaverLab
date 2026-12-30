import { MODEL_NAME_RE } from '#shared/modelName';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getOllamaUrl } from './settings.service';
import { chatOptionsError } from '#shared/chatOptions';
import { deleteChatImages, imageIds, readChatImage } from './chatImages.service';
import { threadOf, toTree, treeError } from '#shared/messageTree';

// --- Chat manuel (page WebUI) ------------------------------------------------------------------
//
// Deux rôles :
// 1. relayer une requête de chat vers Ollama (`/api/chat`, en streaming) après validation ;
// 2. enregistrer les conversations, un fichier JSON par conversation dans webui/.data/conversations/
//    (dossier .data ignoré par git, comme settings.json : données locales à la machine).
//
// La conversation est construite côté client (composable useChat.js) et enregistrée en entier après
// chaque réponse : le serveur ne fait que valider et stocker, il n'a pas d'état.

const CONVERSATIONS_DIR = fileURLToPath(new URL('../../.data/conversations/', import.meta.url));

// Réglages d'une conversation. Chaque valeur à null = valeur du modèle (modelfile) ou du serveur Ollama.
// Les neuf premiers partent dans `options` de la requête Ollama ; keep_alive et format sont des paramètres
// à part de la requête (voir buildOllamaPayload), rangés ici pour être validés et enregistrés au même endroit.
export interface ChatOptions {
  temperature: number | null
  num_ctx: number | null
  num_predict: number | null
  top_p: number | null
  top_k: number | null
  min_p: number | null
  repeat_penalty: number | null
  seed: number | null
  stop: string[] | null // séquences d'arrêt : la génération s'arrête dès que l'une apparaît
  keep_alive: string | null // durée de maintien en mémoire après la réponse : « 30m », « 1h », « -1 » (toujours)
  format: 'json' | Record<string, unknown> | null // sortie structurée : JSON libre, ou conforme à un schéma JSON
}

const OLLAMA_OPTION_KEYS = ['temperature', 'num_ctx', 'num_predict', 'top_p', 'top_k', 'min_p', 'repeat_penalty', 'seed', 'stop'] as const;

export interface ChatMessage {
  id: string
  parent: string | null // message précédent ; même parent = variantes (shared/messageTree.ts)
  role: 'user' | 'assistant'
  content: string
  images?: Array<{ id: string; width: number; height: number; label?: string }> // images jointes : fichiers de chatImages.service.ts
  files?: Array<{ name: string; text: string }> // fichiers texte joints : envoyés devant le texte (app/utils/chatFiles.js)
  thinking?: string
  model?: string // modèle qui a produit la réponse (on peut changer de modèle en cours de conversation)
  provider?: string // fournisseur de ce modèle (absent = Ollama)
  provider_name?: string // son nom au moment de la réponse, pour l'affichage
  stats?: Record<string, number | string | null>
  settings?: { options: Partial<ChatOptions>; think: boolean | null; system: string } // réglages de cette réponse (30/12)
  error?: string
}

export interface Conversation {
  id: string
  title: string
  model: string | null
  provider: string // 'ollama' ou id d'un fournisseur ajouté ; conversations d'avant le 18/12 : 'ollama'
  system: string
  options: ChatOptions
  think: boolean
  messages: ChatMessage[] // tout l'arbre, un parent toujours avant ses enfants
  leaf: string | null // fin du fil affiché ; null = aucun message
  created_at: string
  updated_at: string
}

export interface ChatRequest {
  model: string
  provider: string // 'ollama' ou id d'un fournisseur ajouté (le modèle est alors le nom d'un de ses presets)
  messages: Array<{ role: 'user' | 'assistant'; content: string; images?: string[] }> // images en base64, format d'Ollama
  system: string
  options: ChatOptions
  think: boolean | null // null = modèle sans capacité thinking : paramètre non envoyé
  continue: boolean // « Continuer » : le dernier message est une réponse inachevée du modèle, qu'Ollama prolonge
}

const fail = (message: string) => {
  throw createError({ statusCode: 400, statusMessage: message });
};

// Bornes et règles : catalogue partagé avec le panneau des réglages du chat (shared/chatOptions.ts) — la page
// bloque l'envoi avec le même message que celui renvoyé ici
export function validateChatOptions(o: unknown): ChatOptions {
  const v = (o ?? {}) as Record<string, unknown>;
  const error = chatOptionsError(v);
  if (error) fail(error);
  return {
    temperature: (v.temperature ?? null) as number | null,
    num_ctx: (v.num_ctx ?? null) as number | null,
    num_predict: (v.num_predict ?? null) as number | null,
    top_p: (v.top_p ?? null) as number | null,
    top_k: (v.top_k ?? null) as number | null,
    min_p: (v.min_p ?? null) as number | null,
    repeat_penalty: (v.repeat_penalty ?? null) as number | null,
    seed: (v.seed ?? null) as number | null,
    stop: (v.stop ?? null) as string[] | null,
    keep_alive: (v.keep_alive ?? null) as string | null,
    format: (v.format ?? null) as ChatOptions['format'],
  };
}

const MODEL_RE = MODEL_NAME_RE;
const PROVIDER_RE = /^[\w-]{1,64}$/;

/** Id de fournisseur d'une requête ou d'une conversation : absent = Ollama. L'existence se vérifie à l'usage. */
function validateProviderId(v: unknown): string {
  if (v == null || v === '') return 'ollama';
  if (typeof v !== 'string' || !PROVIDER_RE.test(v)) fail('Fournisseur invalide');
  return v as string;
}

export async function validateChatRequest(body: unknown): Promise<ChatRequest> {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.model !== 'string' || !MODEL_RE.test(b.model)) fail('Modèle invalide');
  if (!Array.isArray(b.messages) || !b.messages.length) fail('Aucun message');
  const messages = await Promise.all((b.messages as unknown[]).map(async (m) => {
    const msg = (m ?? {}) as Record<string, unknown>;
    if (msg.role !== 'user' && msg.role !== 'assistant') fail('Rôle de message invalide');
    if (typeof msg.content !== 'string') fail('Contenu de message invalide');
    const ids = imageIds(msg.images);
    if (!ids || (ids.length && msg.role !== 'user')) fail('Images du message invalides');
    const images = await Promise.all(ids!.map(async (id) => (await readChatImage(String(b.conversation ?? ''), id)).toString('base64')));
    return { role: msg.role as 'user' | 'assistant', content: msg.content as string, ...(images.length ? { images } : {}) };
  }));
  const continuing = b.continue === true;
  // une requête normale se termine par le message de l'utilisateur ; « Continuer », par la réponse à prolonger
  if (messages[messages.length - 1]!.role !== (continuing ? 'assistant' : 'user')) {
    fail(continuing ? 'Rien à continuer : le dernier message n\'est pas une réponse du modèle' : 'Le dernier message doit venir de l\'utilisateur');
  }
  if (b.system != null && typeof b.system !== 'string') fail('Prompt système invalide');
  if (b.think != null && typeof b.think !== 'boolean') fail('Paramètre de réflexion invalide');
  return {
    model: b.model as string,
    provider: validateProviderId(b.provider),
    messages,
    system: ((b.system as string | undefined) ?? '').trim(),
    options: validateChatOptions(b.options),
    think: (b.think ?? null) as boolean | null,
    continue: continuing,
  };
}

/** Corps exact de la requête envoyée à Ollama (aussi renvoyé au navigateur pour la vue « requête brute »). */
export function buildOllamaPayload(req: ChatRequest): Record<string, unknown> {
  // seules les options fixées partent : les autres gardent la valeur du modelfile
  const options = Object.fromEntries(
    OLLAMA_OPTION_KEYS.filter((k) => req.options[k] !== null).map((k) => [k, req.options[k]]),
  );
  const messages = req.system ? [{ role: 'system', content: req.system }, ...req.messages] : req.messages;
  const payload: Record<string, unknown> = { model: req.model, messages, stream: true, options };
  if (req.think !== null) payload.think = req.think;
  if (req.options.keep_alive !== null) payload.keep_alive = req.options.keep_alive;
  if (req.options.format !== null) payload.format = req.options.format;
  return payload;
}

/** Requête de chat en streaming vers Ollama ; `signal` coupe la génération (bouton Arrêter).
 *  Les fournisseurs ajoutés passent par leur adaptateur (chatProviders.service.ts). */
export function chatStream(payload: Record<string, unknown>, signal: AbortSignal): Promise<Response> {
  return fetch(getOllamaUrl('/api/chat'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
}

// --- Conversations enregistrées -----------------------------------------------------------------

// id généré côté client (date + aléa) : vérifié avant de servir de nom de fichier (pas de « ../ »)
const ID_RE = /^[\w-]{1,80}$/;

function conversationPath(id: string): string {
  if (!ID_RE.test(id)) throw createError({ statusCode: 400, statusMessage: 'Identifiant de conversation invalide' });
  return join(CONVERSATIONS_DIR, `${id}.json`);
}

export interface ConversationSummary {
  id: string
  title: string
  model: string | null
  provider: string
  message_count: number
  updated_at: string
}

// Conversations d'avant l'arbre de messages (30/12) : converties à la lecture, le fichier au prochain enregistrement
const parseConversation = (json: string): Conversation => toTree(JSON.parse(json) as Conversation);

export async function listConversations(): Promise<ConversationSummary[]> {
  let files: string[];
  try {
    files = (await readdir(CONVERSATIONS_DIR)).filter((f) => f.endsWith('.json'));
  } catch {
    return []; // dossier pas encore créé : aucune conversation
  }
  const summaries: ConversationSummary[] = [];
  for (const file of files) {
    try {
      const c = parseConversation(await readFile(join(CONVERSATIONS_DIR, file), 'utf-8'));
      summaries.push({ id: c.id, title: c.title, model: c.model, provider: c.provider ?? 'ollama', message_count: threadOf(c.messages, c.leaf).length, updated_at: c.updated_at });
    } catch {
      // fichier illisible (écriture interrompue…) : ignoré plutôt que de casser toute la liste
    }
  }
  return summaries.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export interface SearchResult {
  id: string // conversation
  count: number // messages qui contiennent le texte, toutes variantes comprises
  message: string | null // premier d'entre eux, dans le fil affiché si possible ; null : seulement dans le titre
  before: string
  match: string
  after: string
}

// sans accents ni majuscules, à longueur égale : la position trouvée sert aussi dans le texte d'origine
const fold = (s: string) => s.replace(/[\u00c0-\u024f]/g, (c) => c.normalize('NFD')[0]!).toLowerCase();

/** Conversations qui contiennent ce texte : titre, messages, fichiers joints. Pas les réflexions. */
export async function searchConversations(query: string): Promise<SearchResult[]> {
  const q = fold(query.normalize('NFC').trim().replace(/\s+/g, ' '));
  if (q.length < 2) return [];
  const files = (await readdir(CONVERSATIONS_DIR).catch(() => [] as string[])).filter((f) => f.endsWith('.json'));
  const results = await Promise.all(files.map(async (file): Promise<SearchResult | null> => {
    try {
      const c = parseConversation(await readFile(join(CONVERSATIONS_DIR, file), 'utf-8'));
      const found = c.messages.flatMap((m) => {
        for (const raw of [m.content, ...(m.files ?? []).flatMap((f) => [f.name, f.text])]) {
          const text = raw.normalize('NFC').replace(/\s+/g, ' ');
          const at = fold(text).indexOf(q);
          if (at >= 0) return [{ message: m.id, before: text.slice(Math.max(0, at - 30), at), match: text.slice(at, at + q.length), after: text.slice(at + q.length, at + q.length + 60) }];
        }
        return [];
      });
      const shown = new Set(threadOf(c.messages, c.leaf).map((m) => m.id));
      const best = found.find((f) => shown.has(f.message)) ?? found[0];
      if (best) return { id: c.id, count: found.length, ...best };
      return fold(c.title.normalize('NFC')).includes(q) ? { id: c.id, count: 0, message: null, before: '', match: '', after: '' } : null;
    } catch {
      return null; // fichier illisible : ignoré, comme dans la liste
    }
  }));
  return results.filter((r) => r !== null);
}

export async function getConversation(id: string): Promise<Conversation> {
  try {
    return parseConversation(await readFile(conversationPath(id), 'utf-8'));
  } catch (e: any) {
    if (e?.statusCode) throw e;
    throw createError({ statusCode: 404, statusMessage: 'Conversation introuvable' });
  }
}

// mêmes limites que la page (app/utils/chatFiles.js)
const validFiles = (files: unknown) => files == null || (Array.isArray(files) && files.length <= 10
  && files.every((f) => typeof f?.name === 'string' && f.name.length <= 255 && typeof f.text === 'string' && f.text.length <= 200_000));

export function validateConversation(id: string, body: unknown): Conversation {
  const b = (body ?? {}) as Record<string, unknown>;
  if (b.id !== id) fail('Identifiant incohérent');
  if (typeof b.title !== 'string') fail('Titre invalide');
  if (b.model != null && (typeof b.model !== 'string' || !MODEL_RE.test(b.model))) fail('Modèle invalide');
  if (typeof b.system !== 'string') fail('Prompt système invalide');
  if (!Array.isArray(b.messages)) fail('Messages invalides');
  for (const m of b.messages as Array<Record<string, unknown>>) {
    if ((m?.role !== 'user' && m?.role !== 'assistant') || typeof m.content !== 'string' || !imageIds(m.images) || !validFiles(m.files)) fail('Message invalide');
  }
  const treeProblem = treeError(b.messages as unknown[], b.leaf);
  if (treeProblem) fail(treeProblem);
  const now = new Date().toISOString();
  return {
    id,
    title: (b.title as string).slice(0, 200),
    model: (b.model ?? null) as string | null,
    provider: validateProviderId(b.provider),
    system: b.system as string,
    options: validateChatOptions(b.options),
    think: b.think !== false,
    messages: b.messages as ChatMessage[],
    leaf: (b.leaf ?? null) as string | null,
    created_at: typeof b.created_at === 'string' ? b.created_at : now,
    updated_at: now,
  };
}

export async function saveConversation(conversation: Conversation): Promise<void> {
  await mkdir(CONVERSATIONS_DIR, { recursive: true });
  await writeFile(conversationPath(conversation.id), JSON.stringify(conversation, null, 2) + '\n', 'utf-8');
}

// Renommage seul : updated_at inchangé, pour qu'un renommage ne fasse pas remonter la conversation en tête de liste
export async function renameConversation(id: string, title: unknown): Promise<string> {
  if (typeof title !== 'string' || !title.trim()) fail('Titre vide');
  const conversation = await getConversation(id);
  conversation.title = (title as string).trim().replace(/\s+/g, ' ').slice(0, 200);
  await saveConversation(conversation);
  return conversation.title;
}

// Changement de variante : seule la fin du fil affiché change (updated_at inchangé, comme un renommage)
export async function setConversationLeaf(id: string, leaf: unknown): Promise<string> {
  const conversation = await getConversation(id);
  if (!conversation.messages.some((m) => m.id === leaf)) fail('Fin du fil inconnue');
  conversation.leaf = leaf as string;
  await saveConversation(conversation);
  return conversation.leaf;
}

export async function deleteConversation(id: string): Promise<void> {
  await rm(conversationPath(id), { force: true });
  await deleteChatImages(id);
}
