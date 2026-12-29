// Arbre de messages du chat : chaque message connaît son `parent` (celui qui le précède). Deux messages de même
// parent sont deux VARIANTES. La page n'affiche qu'un FIL : le chemin du début jusqu'à `leaf`, la feuille active.
// Fonctions pures, lues par la page (useChat.js) et par le serveur (chat.service.ts).
//
// Invariant : dans le tableau, un parent est toujours placé AVANT ses enfants (on ajoute toujours à la fin).
// Une seule lecture suffit donc pour vérifier l'arbre, et une boucle est impossible.

export interface TreeMessage {
  id: string
  parent: string | null // null = premier message d'un fil
  role: 'user' | 'assistant'
}

/** Le fil affiché : remonte de parent en parent depuis `leaf`, puis remet dans l'ordre. */
export function threadOf<T extends TreeMessage>(messages: T[], leaf: string | null): T[] {
  const byId = new Map(messages.map((m) => [m.id, m]));
  const thread: T[] = [];
  let current = leaf === null ? undefined : byId.get(leaf);
  // borne : sur un arbre invalide (boucle), on s'arrête au lieu de figer la page
  while (current && thread.length < messages.length) {
    thread.push(current);
    current = current.parent === null ? undefined : byId.get(current.parent);
  }
  return thread.reverse();
}

/** Les variantes d'un message (lui compris), de la plus ancienne à la plus récente. */
export function variantsOf<T extends TreeMessage>(messages: T[], id: string): T[] {
  const message = messages.find((m) => m.id === id);
  return message ? messages.filter((m) => m.parent === message.parent) : [];
}

/** Le bout du fil qui passe par `id` : à chaque embranchement, l'enfant le plus récent. */
export function latestLeaf(messages: TreeMessage[], id: string): string {
  let leaf = id;
  // les enfants étant après leur parent, une seule lecture par niveau, à partir de la position courante
  let i = messages.findIndex((m) => m.id === id);
  while (i !== -1) {
    leaf = messages[i]!.id;
    i = messages.findLastIndex((m) => m.parent === leaf);
  }
  return leaf;
}

/** Les messages sans `id` ni tout ce qui le suit, dans toutes ses branches. */
export function withoutBranch<T extends TreeMessage>(messages: T[], id: string): T[] {
  const removed = new Set([id]);
  // un parent est toujours avant ses enfants : une seule lecture suffit
  return messages.filter((m) => {
    if (m.parent !== null && removed.has(m.parent)) removed.add(m.id);
    return !removed.has(m.id);
  });
}

/** Conversation d'avant l'arbre (simple liste) : chaque message prend le précédent comme parent.
 *  Déjà un arbre : rendue telle quelle. Ne modifie pas l'objet reçu. */
export function toTree<C extends { messages: any[]; leaf?: string | null }>(conversation: C): C & { leaf: string | null } {
  const { messages } = conversation;
  if (messages.every((m) => typeof m.id === 'string')) {
    return { ...conversation, leaf: conversation.leaf ?? messages.at(-1)?.id ?? null };
  }
  const converted = messages.map((m, i) => ({ ...m, id: `m${i + 1}`, parent: i ? `m${i}` : null }));
  return { ...conversation, messages: converted, leaf: converted.at(-1)?.id ?? null };
}

const ID_RE = /^[\w-]{1,80}$/;

/** Message d'erreur si l'arbre est invalide, '' sinon. */
export function treeError(messages: unknown[], leaf: unknown): string {
  const roles = new Map<string, unknown>(); // messages déjà lus : un parent doit s'y trouver
  for (const item of messages) {
    const m = (item ?? {}) as Record<string, unknown>;
    if (typeof m.id !== 'string' || !ID_RE.test(m.id)) return 'Message sans identifiant valide';
    if (roles.has(m.id)) return 'Deux messages ont le même identifiant';
    if (m.parent !== null && (typeof m.parent !== 'string' || !roles.has(m.parent))) return 'Message rattaché à un message inconnu';
    if (m.role === 'assistant' && (m.parent === null || roles.get(m.parent as string) !== 'user')) {
      return 'Une réponse doit suivre un message de l\'utilisateur';
    }
    roles.set(m.id, m.role);
  }
  if (messages.length ? typeof leaf !== 'string' || !roles.has(leaf) : leaf != null) return 'Fin du fil inconnue';
  return '';
}
