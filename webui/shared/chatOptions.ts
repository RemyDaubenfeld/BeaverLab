// --- Réglages d'une conversation du chat (page WebUI) : catalogue partagé ------------------------
//
// Lu à la fois par le navigateur (panneau des réglages, components/chat/ChatSettings.vue) et par le serveur
// (validation de POST /api/chat et des conversations enregistrées, server/services/chat.service.ts), via l'alias
// `#shared` de Nuxt : les bornes n'existent qu'ici, la page et le serveur ne peuvent pas diverger.
//
// Une valeur null = « valeur du modèle » : celle du modelfile (Ollama) ou du preset (llama.cpp), sinon le défaut
// du moteur. Rien d'autre que des données et des fonctions pures : pas d'import de Vue ni de Nitro.

export interface ChatOptionField {
  key: string
  label: string
  min: number
  max: number
  step: number
  integer?: boolean
  fallback: number // valeur proposée quand on décoche « valeur du modèle »
  ollamaDefault: string // appliquée par Ollama quand ni la conversation ni le modelfile ne la fixent
  llamacppDefault: string | null // idem pour llama-server (ni la conversation ni le preset) ; null = sans objet
  help: string // infobulle : ce que fait le réglage…
  tips: string[] // …effet d'une valeur haute ou basse, valeurs courantes
}

// Section « Génération »
export const BASE_FIELDS: ChatOptionField[] = [
  {
    key: 'temperature', label: 'Température', min: 0, max: 2, step: 0.1, fallback: 0.7, ollamaDefault: '0.8', llamacppDefault: '0.8',
    help: 'Dose de hasard dans le choix de chaque mot.',
    tips: ['Plus haute : réponses plus variées et créatives, mais plus d\'erreurs.', 'Plus basse : réponses plus prévisibles ; 0 = toujours le mot le plus probable.', 'Courant : 0 – 0.3 pour du code ou des faits, 0.7 – 1 pour de la rédaction.'],
  },
  {
    // llama.cpp : pas de contexte par requête (ctx-size du preset), champ masqué
    key: 'num_ctx', label: 'Contexte (num_ctx)', min: 512, max: 262144, step: 1024, fallback: 8192, integer: true, ollamaDefault: '4096', llamacppDefault: null,
    help: 'Mémoire de la conversation, en tokens : prompt système + historique + réponse doivent y tenir.',
    tips: ['Défaut d\'Ollama réglable sur le serveur avec OLLAMA_CONTEXT_LENGTH ; le modelfile peut fixer le sien.', 'Plus grand : conversations plus longues, mais plus de VRAM (le KV cache grossit avec lui) et un rechargement du modèle.', 'Au-delà, Ollama oublie silencieusement le début de la conversation (voir la jauge sous le fil).', 'Courant : 4096 – 16384 sur 4 Go de VRAM ; le maximum dépend du modèle.'],
  },
  {
    key: 'num_predict', label: 'Tokens max', min: 16, max: 32768, step: 256, fallback: 4096, integer: true, ollamaDefault: 'illimité', llamacppDefault: 'illimité',
    help: 'Longueur maximale d\'une réponse, réflexion comprise.',
    tips: ['Illimité : la réponse s\'arrête d\'elle-même, ou quand le contexte est plein.', 'Trop bas : réponse coupée (bouton « Continuer » pour la prolonger), ou vide si la réflexion a tout consommé.', 'Courant : 1024 – 4096 ; 8192 et plus pour un modèle à réflexion.'],
  },
];

// Section « Échantillonnage »
export const SAMPLING_FIELDS: ChatOptionField[] = [
  {
    key: 'top_p', label: 'top_p', min: 0, max: 1, step: 0.05, fallback: 0.9, ollamaDefault: '0.9', llamacppDefault: '0.95',
    help: 'Ne garde que les mots les plus probables dont les probabilités cumulées atteignent top_p (« nucleus sampling »).',
    tips: ['Plus bas : vocabulaire plus restreint, réponses plus sûres.', 'Plus haut : plus de diversité ; 1 = aucun filtre.', 'Courant : 0.8 – 0.95.'],
  },
  {
    key: 'top_k', label: 'top_k', min: 1, max: 1000, step: 1, fallback: 40, integer: true, ollamaDefault: '40', llamacppDefault: '40',
    help: 'Ne garde que les k mots les plus probables à chaque étape.',
    tips: ['Plus bas : réponses plus conservatrices ; 1 = toujours le mot le plus probable.', 'Plus haut : plus de diversité.', 'Courant : 20 – 100.'],
  },
  {
    key: 'min_p', label: 'min_p', min: 0, max: 1, step: 0.01, fallback: 0.05, ollamaDefault: '0', llamacppDefault: '0.05',
    help: 'Écarte les mots dont la probabilité est inférieure à min_p × celle du mot le plus probable.',
    tips: ['0 = désactivé.', 'S\'adapte à la confiance du modèle : filtre fort quand il est sûr de lui, faible quand il hésite.', 'Alternative à top_p / top_k, utile surtout à température élevée.', 'Courant : 0.02 – 0.1.'],
  },
  {
    key: 'repeat_penalty', label: 'repeat_penalty', min: 0, max: 5, step: 0.05, fallback: 1.1, ollamaDefault: '1.1', llamacppDefault: '1.0',
    help: 'Pénalise les mots déjà employés récemment (les 64 derniers tokens par défaut).',
    tips: ['1 = aucune pénalité ; au-dessus de 1 : moins de répétitions ; en dessous : les favorise.', 'Trop haut (> 1.3) : le modèle évite des mots nécessaires et le texte se dégrade.', 'Courant : 1.0 – 1.2. Utile contre un modèle qui boucle.'],
  },
  {
    key: 'seed', label: 'Seed', min: 0, max: 2147483647, step: 1, fallback: 42, integer: true, ollamaDefault: 'aléatoire', llamacppDefault: 'aléatoire',
    help: 'Graine du tirage aléatoire.',
    tips: ['Aléatoire : un nouveau tirage à chaque requête, donc des réponses différentes.', 'Fixe : même modèle + mêmes réglages + même question = même réponse, même à température élevée.', 'Utile pour comparer l\'effet d\'un seul réglage, ou deux modèles dans les mêmes conditions.', 'N\'importe quel entier convient : seule compte la répétition de la même valeur.'],
  },
];

export const NUMBER_FIELDS: ChatOptionField[] = [...BASE_FIELDS, ...SAMPLING_FIELDS];

// Réglages qu'un SERVICE EN LIGNE reçoit (fournisseur compatible OpenAI marqué « cloud ») : ceux de l'API OpenAI
// standard. top_k, min_p et repeat_penalty sont des extensions de llama-server, qu'un service peut refuser (HTTP 400) :
// ni envoyés (chatProviders.service.ts) ni proposés (ChatSettings.vue). « stop » fait aussi partie du standard.
export const CLOUD_OPTION_KEYS = ['temperature', 'num_predict', 'top_p', 'seed', 'stop'];

// Séquences d'arrêt : la génération s'arrête dès que l'une apparaît
export const STOP_MAX_COUNT = 8;
export const STOP_MAX_LENGTH = 100;
// Garder chargé (Ollama) : « 30m », « 1h », « 90s », « -1 » (toujours), « 0 » (décharger tout de suite)
export const KEEP_ALIVE_RE = /^(-1|0|\d{1,5}[smh])$/;
// Sortie structurée : 'json', ou un schéma JSON (objet) de taille raisonnable
export const FORMAT_MAX_LENGTH = 20000;

/** Erreur d'un réglage numérique (null = valeur du modèle, acceptée), ou '' si la valeur est bonne. */
export function fieldError(field: ChatOptionField, value: unknown): string {
  if (value === null || value === undefined) return '';
  const ok = typeof value === 'number' && Number.isFinite(value) && value >= field.min && value <= field.max
    && (!field.integer || Number.isInteger(value));
  return ok ? '' : `${field.label} : entre ${field.min} et ${field.max}${field.integer ? ' (nombre entier)' : ''}`;
}

/** Erreur des séquences d'arrêt (null = valeur du modèle), ou ''. */
export function stopError(stop: unknown): string {
  if (stop === null || stop === undefined) return '';
  const ok = Array.isArray(stop) && stop.length > 0 && stop.length <= STOP_MAX_COUNT
    && stop.every((s) => typeof s === 'string' && s.length > 0 && s.length <= STOP_MAX_LENGTH);
  return ok ? '' : `Séquences d'arrêt : de 1 à ${STOP_MAX_COUNT}, de ${STOP_MAX_LENGTH} caractères max`;
}

/** Erreur de « Garder chargé » (null = réglage du serveur Ollama), ou ''. */
export function keepAliveError(value: unknown): string {
  if (value === null || value === undefined) return '';
  return typeof value === 'string' && KEEP_ALIVE_RE.test(value) ? '' : 'Garder chargé : durée invalide (ex. 30m, 1h, -1)';
}

/** Erreur de la sortie structurée (null = texte libre), ou ''. */
export function formatError(value: unknown): string {
  if (value === null || value === undefined || value === 'json') return '';
  const ok = typeof value === 'object' && !Array.isArray(value) && JSON.stringify(value).length <= FORMAT_MAX_LENGTH;
  return ok ? '' : 'Sortie structurée : json, ou un schéma JSON (objet)';
}

/** Première erreur dans les réglages d'une conversation, ou '' s'ils sont tous valides. */
export function chatOptionsError(options: Record<string, unknown>): string {
  for (const field of NUMBER_FIELDS) {
    const e = fieldError(field, options[field.key]);
    if (e) return e;
  }
  return stopError(options.stop) || keepAliveError(options.keep_alive) || formatError(options.format);
}

// --- Infobulles des réglages qui ne sont pas des nombres --------------------------------------

export const FORMAT_TOOLTIP = [
  'Contraint la forme de la réponse.',
  '',
  'JSON : la réponse est un JSON valide, de forme libre.',
  'Schéma : la réponse respecte un schéma JSON (propriétés, types, champs obligatoires).',
  '',
  'La contrainte garantit la forme, pas le contenu : demande quand même du JSON dans ton message.',
].join('\n');

export const KEEP_ALIVE_TOOLTIP = [
  'Durée pendant laquelle le modèle reste chargé en mémoire après la réponse.',
  '',
  'Réglage du serveur : OLLAMA_KEEP_ALIVE (valeur visible dans Paramétrage → Ollama).',
  'Toujours : le modèle n\'est jamais déchargé automatiquement (il occupe la VRAM).',
  'Décharger après la réponse : libère la VRAM tout de suite, mais le prochain message rechargera le modèle.',
].join('\n');

// Exemple proposé quand on choisit « JSON conforme à un schéma »
export const EXAMPLE_SCHEMA = { type: 'object', properties: { nom: { type: 'string' }, age: { type: 'integer' } }, required: ['nom', 'age'] };
