import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODEL_NAME_RE } from '#shared/modelName';

// --- Réglages de la WebUI ----------------------------------------------------------------------
//
// Enregistrés dans webui/.data/settings.json (dossier .data déjà ignoré par git : ce sont des réglages
// locaux, propres à chaque machine). Un réglage à null = valeur par défaut :
// - ollama_url        : http://localhost:11434
// - default_judge     : DEFAULT_JUDGE de benchmark_tool/lib/config.py (benchmark-judge:latest)
// - default_chat_models : modèle d'une nouvelle conversation (page WebUI), UN PAR FOURNISSEUR : { 'ollama': 'gemma4:e4b',
//                       '<id>': '<preset>' } — celui du fournisseur global s'applique ; absent = modèle chargé, sinon le premier.
//                       (Avant le 18/12 : default_chat_model + default_chat_provider, convertis à la lecture.)
// - benchmark_options : DEFAULT_TEMPERATURE / NUM_CTX / NUM_PREDICT de lib/config.py
// - providers         : fournisseurs AJOUTÉS (étape 4bis, 14/12) ; Ollama n'y figure pas : il est toujours là
//                       (stockage des modèles, téléchargement, import, juge du benchmark), décrit par ollama_url
// - global_provider   : fournisseur utilisé partout par défaut (id d'un fournisseur ajouté) ; null = Ollama
//
// Les clés API des fournisseurs sont dans ce fichier en clair (comme un .env) : il n'est lisible que localement et
// ignoré par git. Elles ne sortent jamais vers le navigateur (publicSettings) ni dans les logs.
//
// Lu une fois puis gardé en mémoire : getOllamaUrl() est appelé à chaque requête vers Ollama (plusieurs
// fois par seconde avec le polling), relire le fichier à chaque fois serait inutile.

const SETTINGS_PATH = fileURLToPath(new URL('../../.data/settings.json', import.meta.url));

export const DEFAULT_OLLAMA_URL = 'http://localhost:11434';

export interface BenchmarkOptionsSetting {
  temperature: number | null // null = valeur du modèle
  num_ctx: number | null
  num_predict: number
  seed?: number | null // null = aléatoire ; absente = défaut de lib/config.py
}

// Types de fournisseurs qu'on peut ajouter :
//   llamacpp : llama-server en mode routeur (presets de models.ini synchronisés avec Ollama, déchargement…) ;
//   openai   : tout serveur à l'API OpenAI (/v1/models, /v1/chat/completions) — Strata, LM Studio, vLLM… (20/12).
//              Modèles servis tels quels : ni presets, ni déchargement (l'API OpenAI n'en a pas).
export const PROVIDER_TYPES = ['llamacpp', 'openai'] as const;
export type ProviderType = (typeof PROVIDER_TYPES)[number];

export interface ProviderSetting {
  id: string // identifiant stable (minuscules, chiffres, tirets), sert dans l'adresse de son onglet
  name: string // nom affiché
  type: ProviderType
  url: string // origine seule, ex. http://localhost:11435 — sauf service en ligne : adresse de l'API (voir cloud)
  container: string | null // conteneur Docker (configuration, logs) ; null = pas de conteneur connu
  api_key?: string | null // clé API (llama-server --api-key, services en ligne) : envoyée en « Authorization: Bearer »
  // Service en ligne (type openai seulement, 28/12) : OpenRouter, Groq, Mistral, un tunnel vers un notebook Kaggle…
  //   - url = adresse de l'API telle que la donne le service, version comprise (https://openrouter.ai/api/v1,
  //     https://generativelanguage.googleapis.com/v1beta/openai) ; sans chemin, « /v1 » est ajouté (openaiApiBase) ;
  //   - requêtes au format OpenAI standard seulement (pas les extensions de llama-server : top_k, min_p,
  //     chat_template_kwargs… qu'un service peut refuser) ; rien à charger ni à décharger, pas de carte graphique ;
  //   - models : modèles proposés et capacités déclarées à la main (l'API OpenAI ne les donne pas) ; absent ou vide =
  //     tous ceux de /models, en texte seul.
  cloud?: boolean
  models?: CloudModel[]
}

// Capacités qu'on peut déclarer pour un modèle en ligne (« completion » est toujours là). Pas « thinking » : les tests
// de réflexion passent deux fois, réflexion activée puis coupée, et l'API OpenAI n'a pas d'interrupteur commun
// (chat_template_kwargs est une extension de llama-server) — les deux passages seraient identiques.
export const CLOUD_CAPABILITIES = ['tools', 'vision'] as const;

export interface CloudModel {
  id: string // identifiant du modèle chez le service (ex. deepseek/deepseek-chat-v3:free)
  capabilities: string[] // parmi CLOUD_CAPABILITIES
}

/**
 * Adresse de l'API OpenAI d'un fournisseur, sans « / » final : on y ajoute /models, /chat/completions. Serveur local :
 * <origine>/v1. Service en ligne : l'adresse enregistrée (déjà avec sa version), ou <origine>/v1 si elle n'a pas de chemin.
 */
export function openaiApiBase(p: Pick<ProviderSetting, 'url' | 'cloud'>): string {
  const url = p.url.replace(/\/+$/, '');
  if (!p.cloud) return `${url}/v1`;
  return new URL(url).pathname.replace(/\/+$/, '') ? url : `${url}/v1`;
}

// Ce que le navigateur reçoit d'un fournisseur : jamais la clé, seulement le fait qu'il en a une
export type PublicProvider = Omit<ProviderSetting, 'api_key'> & { has_api_key: boolean };

export function publicProvider({ api_key, ...p }: ProviderSetting): PublicProvider {
  return { ...p, has_api_key: !!api_key };
}

/** Réglages tels qu'envoyés au navigateur (GET et PUT /api/settings) : clés API retirées */
export function publicSettings(settings: WebUiSettings) {
  return { ...settings, providers: (settings.providers ?? []).map(publicProvider) };
}

export const OLLAMA_PROVIDER_ID = 'ollama';

export interface WebUiSettings {
  ollama_url: string | null
  default_judge: string | null
  default_chat_models?: Record<string, string>
  benchmark_options: BenchmarkOptionsSetting | null
  providers?: ProviderSetting[]
  global_provider?: string | null
}

const EMPTY: WebUiSettings = {
  ollama_url: null, default_judge: null, default_chat_models: {}, benchmark_options: null, providers: [], global_provider: null,
};

let current: WebUiSettings | null = null;

// ancien format (un seul modèle de chat par défaut, 18/12) → un modèle par fournisseur
function migrate(raw: WebUiSettings & { default_chat_model?: string | null, default_chat_provider?: string | null }): WebUiSettings {
  const { default_chat_model: model, default_chat_provider: provider, ...rest } = raw;
  if (model && !Object.keys(rest.default_chat_models ?? {}).length) {
    rest.default_chat_models = { [provider || OLLAMA_PROVIDER_ID]: model };
  }
  return rest;
}

export function getSettings(): WebUiSettings {
  if (!current) {
    try {
      current = migrate({ ...EMPTY, ...JSON.parse(readFileSync(SETTINGS_PATH, 'utf-8')) });
    } catch {
      current = { ...EMPTY }; // pas encore de fichier (premier lancement) : tout par défaut
    }
  }
  return current!;
}

export function saveSettings(settings: WebUiSettings): void {
  mkdirSync(dirname(SETTINGS_PATH), { recursive: true });
  writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2) + '\n', 'utf-8');
  current = settings;
}

/** Fournisseur ajouté, d'après son id (undefined pour Ollama ou un id inconnu) */
export function getProvider(id: string): ProviderSetting | undefined {
  return (getSettings().providers ?? []).find((p) => p.id === id);
}

/** URL du serveur Ollama (sans « / » final), suivie de `path` : getOllamaUrl('/api/tags') */
export function getOllamaUrl(path = ''): string {
  return (getSettings().ollama_url || DEFAULT_OLLAMA_URL).replace(/\/+$/, '') + path;
}

// --- Validation (PUT /api/settings) -------------------------------------------------------------

const fail = (message: string) => {
  throw createError({ statusCode: 400, statusMessage: message });
};

/** Origine (schéma + hôte + port) d'une URL de serveur ; `label` nomme le serveur dans les erreurs */
export function validateServerUrl(url: unknown, label = 'd\'Ollama', example = 'http://localhost:11434'): string {
  if (typeof url !== 'string') fail(`URL ${label} invalide`);
  let parsed: URL;
  try {
    parsed = new URL(url as string);
  } catch {
    fail(`URL ${label} invalide (ex. ${example})`);
  }
  if (!['http:', 'https:'].includes(parsed!.protocol)) fail(`L'URL ${label} doit commencer par http:// ou https://`);
  // origine seule : les chemins (/api/..., /v1/...) sont ajoutés par la WebUI
  return parsed!.origin;
}

export const validateOllamaUrl = (url: unknown) => validateServerUrl(url);

/**
 * Adresse de l'API d'un service en ligne : origine ET chemin, contrairement aux serveurs locaux — l'API d'OpenRouter est
 * sous /api/v1, celle de Groq sous /openai/v1, celle de Gemini sous /v1beta/openai. Sans requête ni fragment, sans
 * « / » final ; un « /chat/completions » ou « /models » collé par erreur est retiré.
 */
export function validateCloudUrl(url: unknown, label: string): string {
  const origin = validateServerUrl(url, label, 'https://openrouter.ai/api/v1');
  const path = new URL(url as string).pathname.replace(/\/+$/, '').replace(/\/(chat\/completions|models)$/, '');
  return origin + path;
}

export function validateCloudModels(raw: unknown, stored: CloudModel[] | undefined, name: string): CloudModel[] {
  // absent : le formulaire de l'onglet Général ne les envoie pas — on garde ceux choisis dans l'onglet du fournisseur
  if (raw === undefined) return stored ?? [];
  if (raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 200) fail(`Liste de modèles invalide pour « ${name} » (200 au plus)`);
  const seen = new Set<string>();
  return (raw as Array<Record<string, unknown>>).map((m) => {
    if (typeof m?.id !== 'string' || !MODEL_NAME_RE.test(m.id)) fail(`Identifiant de modèle invalide pour « ${name} »`);
    if (seen.has(m.id as string)) fail(`Modèle « ${m.id} » en double pour « ${name} »`);
    seen.add(m.id as string);
    const caps = Array.isArray(m.capabilities) ? m.capabilities : [];
    if (!caps.every((c) => (CLOUD_CAPABILITIES as readonly unknown[]).includes(c))) fail(`Capacité inconnue pour « ${m.id} »`);
    return { id: m.id as string, capabilities: CLOUD_CAPABILITIES.filter((c) => caps.includes(c)) };
  });
}

// Clé API d'un fournisseur envoyé par le formulaire. Le navigateur ne connaît pas la clé enregistrée :
//   api_key absent  → on garde celle déjà enregistrée pour ce fournisseur (même id)
//   api_key ''/null → clé retirée
//   api_key texte   → nouvelle clé
function validateApiKey(raw: unknown, stored: string | null | undefined, name: string): string | null {
  if (raw === undefined) return stored ?? null;
  if (raw === null || raw === '') return null;
  if (typeof raw !== 'string' || !/^[\x21-\x7e]{1,512}$/.test(raw)) fail(`Clé API invalide pour « ${name} » (sans espace, 512 caractères au plus)`);
  return raw as string;
}

function validateProviders(raw: unknown): ProviderSetting[] {
  if (raw == null) return [];
  const storedList = getSettings().providers ?? [];
  const stored = new Map(storedList.map((p) => [p.id, p.api_key]));
  const storedModels = new Map(storedList.map((p) => [p.id, p.models]));
  if (!Array.isArray(raw) || raw.length > 10) fail('Liste de fournisseurs invalide (10 au plus)');
  const ids = new Set<string>([OLLAMA_PROVIDER_ID]);
  return (raw as Array<Record<string, unknown>>).map((p) => {
    const name = typeof p?.name === 'string' ? p.name.trim() : '';
    if (!name || name.length > 40) fail('Nom de fournisseur requis (40 caractères au plus)');
    if (typeof p.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(p.id)) fail(`Identifiant invalide pour « ${name} »`);
    if (ids.has(p.id as string)) fail(`Deux fournisseurs portent l'identifiant « ${p.id} » (« ollama » est réservé)`);
    ids.add(p.id as string);
    if (!PROVIDER_TYPES.includes(p.type as ProviderType)) fail(`Type de fournisseur inconnu pour « ${name} »`);
    const cloud = p.type === 'openai' && p.cloud === true;
    let container: string | null = null;
    if (!cloud && p.container != null && p.container !== '') {
      if (typeof p.container !== 'string' || !/^[\w.-]{1,64}$/.test(p.container)) fail(`Nom de conteneur invalide pour « ${name} »`);
      container = p.container as string;
    }
    const apiKey = validateApiKey(p.api_key, stored.get(p.id as string), name);
    const url = cloud ? validateCloudUrl(p.url, `de « ${name} »`) : validateServerUrl(p.url, `de « ${name} »`, 'http://localhost:11435');
    const models = cloud ? validateCloudModels(p.models, storedModels.get(p.id as string), name) : [];
    return { id: p.id as string, name, type: p.type as ProviderType, url, container,
      ...(apiKey ? { api_key: apiKey } : {}), ...(cloud ? { cloud: true, models } : {}) };
  });
}

export function validateSettings(body: unknown): WebUiSettings {
  const b = (body ?? {}) as Record<string, unknown>;

  const ollamaUrl = b.ollama_url == null || b.ollama_url === '' ? null : validateOllamaUrl(b.ollama_url);

  let judge: string | null = null;
  if (b.default_judge != null && b.default_judge !== '') {
    if (typeof b.default_judge !== 'string' || !MODEL_NAME_RE.test(b.default_judge)) fail('Nom de modèle juge invalide');
    judge = b.default_judge as string;
  }


  let options: BenchmarkOptionsSetting | null = null;
  if (b.benchmark_options != null) {
    const o = b.benchmark_options as Record<string, unknown>;
    const inRange = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
    if (o.temperature !== null && !inRange(o.temperature, 0, 2)) fail('Température invalide (0 à 2, ou valeur du modèle)');
    if (o.num_ctx !== null && !(inRange(o.num_ctx, 512, 262144) && Number.isInteger(o.num_ctx))) fail('Contexte invalide (512 à 262144, ou valeur du modèle)');
    if (!(inRange(o.num_predict, 16, 32768) && Number.isInteger(o.num_predict))) fail('Tokens max invalides (16 à 32768)');
    if (o.seed !== undefined && o.seed !== null && !(inRange(o.seed, 0, 2147483647) && Number.isInteger(o.seed))) fail('Seed invalide (entier de 0 à 2147483647, ou aléatoire)');
    options = { temperature: o.temperature as number | null, num_ctx: o.num_ctx as number | null, num_predict: o.num_predict as number,
      ...(o.seed !== undefined ? { seed: o.seed as number | null } : {}) };
  }

  const providers = validateProviders(b.providers);
  let globalProvider: string | null = null;
  if (b.global_provider != null && b.global_provider !== '' && b.global_provider !== OLLAMA_PROVIDER_ID) {
    if (!providers.some((p) => p.id === b.global_provider)) fail('Le fournisseur global n\'existe pas (supprimé ?) : en choisir un autre');
    globalProvider = b.global_provider as string;
  }

  // un modèle de chat par défaut par fournisseur ; celui d'un fournisseur supprimé part avec lui
  const chatModels: Record<string, string> = {};
  const rawChat = b.default_chat_models ?? {};
  if (typeof rawChat !== 'object' || Array.isArray(rawChat)) fail('Modèles de chat par défaut invalides');
  for (const [provider, model] of Object.entries(rawChat as Record<string, unknown>)) {
    if (model == null || model === '') continue;
    if (typeof model !== 'string' || !MODEL_NAME_RE.test(model)) fail('Nom de modèle de chat invalide');
    if (provider === OLLAMA_PROVIDER_ID || providers.some((p) => p.id === provider)) chatModels[provider] = model as string;
  }

  return { ollama_url: ollamaUrl, default_judge: judge, default_chat_models: chatModels,
    benchmark_options: options, providers, global_provider: globalProvider };
}
