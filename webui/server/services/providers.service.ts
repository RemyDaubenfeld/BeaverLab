import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { $fetch } from 'ofetch';
import { openaiApiBase, type ProviderSetting, type ProviderType } from './settings.service';

const execFileAsync = promisify(execFile);

// --- Fournisseurs ajoutés (étape 4bis, 14/12) ---------------------------------------------------
//
// Ollama garde son propre service (ollama.service.ts, ollamaConfig.service.ts) ; ici, ce qui est propre aux
// fournisseurs ajoutés dans Paramétrage : llama.cpp (llama-server en mode routeur) et les serveurs compatibles OpenAI.

export interface ProbeResult {
  ok: boolean
  version?: string
  message?: string
}

/** En-têtes d'une requête vers un fournisseur : sa clé API, s'il en a une (format OpenAI, compris par llama-server) */
export function authHeaders(apiKey: string | null | undefined): Record<string, string> {
  return apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
}

/**
 * Le serveur répond-il ? Renvoie sa version. `origin` est déjà validée (validateServerUrl) — pour un service en ligne
 * (`cloud`), c'est l'adresse de son API (validateCloudUrl).
 */
export async function probeProvider(type: ProviderType | 'ollama', origin: string, apiKey?: string | null, cloud = false): Promise<ProbeResult> {
  try {
    if (type === 'openai' && cloud) {
      // service en ligne : /models seulement (pas de /props ni /health, propres à llama-server et Strata)
      const data = await cloudModelEntries(openaiApiBase({ url: origin, cloud }), apiKey, 8000);
      return { ok: true, version: `${data.length} modèle${data.length > 1 ? 's' : ''}` };
    }
    if (type === 'ollama') {
      const { version } = await $fetch<{ version: string }>(`${origin}/api/version`, { timeout: 3000 });
      return { ok: true, version };
    }
    if (type === 'openai') {
      // /v1/models : la seule adresse commune à tous les serveurs OpenAI (et elle vérifie la clé) ; la version
      // vient de /props quand le serveur l'imite (Strata : « Strata 0.1.84 »), sinon le nombre de modèles
      const data = await openaiModelEntries(origin, apiKey, 3000);
      const version = await serverVersion(origin, apiKey);
      return { ok: true, version: version ?? `${data.length} modèle${data.length > 1 ? 's' : ''}` };
    }
    // llama-server : /props donne build_info (« b13043-6606b17dd ») ; en mode routeur, sans charger de modèle
    const props = await $fetch<{ build_info?: string }>(`${origin}/props`, { timeout: 3000, headers: authHeaders(apiKey) });
    return { ok: true, version: props.build_info ?? 'version inconnue' };
  } catch (e) {
    // 401 : le serveur répond mais exige une clé (llama-server lancé avec --api-key), ou refuse celle donnée
    const status = (e as { status?: number }).status;
    if (status === 401 || status === 403) {
      return { ok: false, message: apiKey ? 'Clé API refusée' : 'Le serveur demande une clé API' };
    }
    // le service répond mais pas à cette adresse : le plus souvent, chemin de l'API oublié ou incomplet
    if (cloud && status === 404) {
      return { ok: false, message: `Pas d'API OpenAI à ${openaiApiBase({ url: origin, cloud })}/models : vérifier le chemin (ex. https://openrouter.ai/api/v1)` };
    }
    const label = type === 'ollama' ? 'Ollama' : type === 'openai' ? 'compatible OpenAI' : 'llama.cpp';
    return { ok: false, message: `Aucun serveur ${label} ne répond sur ${origin}` };
  }
}

// --- Configuration de llama.cpp (onglet du fournisseur, lecture seule) --------------------------

export interface LlamacppPreset {
  id: string
  loaded: boolean
  settings: Array<{ key: string, value: string }> // réglages du preset, tels que llama-server les a lus
}

export interface LlamacppMount {
  source: string // chemin sur l'ordinateur
  destination: string // chemin dans le conteneur
  readonly: boolean
  role: 'presets' | 'models' | null // fichier de presets (--models-preset), ou dossier d'où viennent les modèles des presets
  presets: number // nombre de presets dont le modèle est dans ce volume
}

export interface LlamacppConfig {
  version: string | null
  reachable: boolean
  role: string | null // « router » : un conteneur, plusieurs modèles (presets)
  max_instances: number | null // modèles chargés en même temps (--models-max)
  autoload: boolean | null // un preset se charge à la première requête
  // conteneur : arguments de sa commande, dossier de son docker-compose, volumes montés (dossiers de l'hôte)
  container: { name: string, args: string[] | null, compose_dir: string | null, mounts: LlamacppMount[] } | null
  presets: LlamacppPreset[]
}

// Arguments ou réglages dont la valeur est secrète : jamais renvoyés tels quels (même règle que les variables
// d'environnement d'Ollama, voir ollamaConfig.service.ts)
const SECRET_KEYS = new Set(['api-key', 'hf-token']);
const MASK = '••••••';

function maskArgs(args: string[]): string[] {
  return args.map((arg, i) => {
    const eq = arg.match(/^--([\w-]+)=/);
    if (eq && SECRET_KEYS.has(eq[1]!)) return `--${eq[1]}=${MASK}`;
    const prev = args[i - 1]?.match(/^--([\w-]+)$/);
    return prev && SECRET_KEYS.has(prev[1]!) ? MASK : arg;
  });
}

export interface ContainerInfo {
  args: string[] | null
  compose_dir: string | null
  mounts: Array<{ source: string, destination: string, readonly: boolean }>
}

export async function readContainer(container: string): Promise<ContainerInfo | null> {
  try {
    // un seul appel : commande, dossier du docker-compose (étiquette posée par docker compose), volumes
    const { stdout } = await execFileAsync('docker', ['inspect', '-f',
      '{{json .Config.Cmd}}\n{{json .Config.Labels}}\n{{json .Mounts}}', container], { timeout: 3000 });
    const [cmd, labels, mounts] = stdout.trim().split('\n').map((line) => JSON.parse(line));
    return {
      args: Array.isArray(cmd) ? maskArgs(cmd.map(String)) : null,
      compose_dir: labels?.['com.docker.compose.project.working_dir'] ?? null,
      mounts: (Array.isArray(mounts) ? mounts : []).map((m: { Source: string, Destination: string, RW: boolean }) => ({
        source: m.Source, destination: m.Destination, readonly: !m.RW,
      })),
    };
  } catch {
    return null; // pas de Docker, ou pas de conteneur de ce nom
  }
}

// rôle de chaque volume : le fichier passé à --models-preset, ou le dossier qui contient le `model` d'au moins un preset
function describeMounts(info: ContainerInfo, presets: LlamacppPreset[]): LlamacppMount[] {
  const args = info.args ?? [];
  const presetFile = args[args.indexOf('--models-preset') + 1];
  const modelPaths = presets.map((p) => p.settings.find((s) => s.key === 'model')?.value).filter((v): v is string => !!v);
  return info.mounts.map((m) => {
    const inside = (path: string) => path === m.destination || path.startsWith(m.destination.replace(/\/$/, '') + '/');
    const count = modelPaths.filter(inside).length;
    const role = args.includes('--models-preset') && presetFile === m.destination ? 'presets' : count || m.destination === '/models' ? 'models' : null;
    return { ...m, role, presets: count };
  });
}

// « [nom]\nclé = valeur\n… » (status.preset de /v1/models) → [{ key, value }]
function parsePreset(text: string | undefined): LlamacppPreset['settings'] {
  return (text ?? '').split('\n')
    .map((line) => line.match(/^\s*([\w-]+)\s*=\s*(.*?)\s*$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map(([, key, value]) => ({ key: key!, value: SECRET_KEYS.has(key!) ? MASK : value! }));
}

export async function getLlamacppConfig(provider: ProviderSetting): Promise<LlamacppConfig> {
  const [props, models, info] = await Promise.all([
    $fetch<Record<string, unknown>>(`${provider.url}/props`, { timeout: 3000, headers: authHeaders(provider.api_key) }).catch(() => null),
    $fetch<{ data: Array<{ id: string, status?: { value?: string, preset?: string } }> }>(`${provider.url}/v1/models`, { timeout: 3000, headers: authHeaders(provider.api_key) }).catch(() => null),
    provider.container ? readContainer(provider.container) : Promise.resolve(null),
  ]);
  const presets: LlamacppPreset[] = (models?.data ?? []).map((m) => ({
    id: m.id,
    loaded: m.status?.value === 'loaded',
    settings: parsePreset(m.status?.preset),
  }));
  return {
    version: (props?.build_info as string) ?? null,
    reachable: !!props,
    role: (props?.role as string) ?? null,
    max_instances: typeof props?.max_instances === 'number' ? props.max_instances : null,
    autoload: typeof props?.models_autoload === 'boolean' ? props.models_autoload : null,
    container: provider.container
      ? { name: provider.container, args: info?.args ?? null, compose_dir: info?.compose_dir ?? null, mounts: info ? describeMounts(info, presets) : [] }
      : null,
    presets,
  };
}

// --- Serveur compatible OpenAI (20/12) -----------------------------------------------------------
//
// Un serveur à l'API OpenAI liste ses modèles dans /v1/models, sans dire ce qu'ils savent faire. Plusieurs
// (Strata, llama-server seul) imitent aussi /props de llama-server : version (build_info), modèle de prompt
// (outils, réflexion), vision, contexte et réglages d'échantillonnage par défaut. On s'en sert quand il répond ;
// /props ne décrit qu'UN modèle (model_alias), donc seulement celui-là, ou le seul modèle servi.

interface OpenaiModelEntry {
  id: string
  status?: { value?: string }
  context_length?: number
  max_model_len?: number
  meta?: { n_ctx?: number }
  architecture?: { input_modalities?: string[] }
  // OpenRouter : prix par token (« 0 » = gratuit) et réglages acceptés (« tools »…)
  pricing?: { prompt?: string, completion?: string }
  supported_parameters?: string[]
}

interface ServerProps {
  build_info?: string
  model_alias?: string
  chat_template?: string
  chat_template_caps?: { supports_tools?: boolean, supports_reasoning_effort?: boolean }
  modalities?: { vision?: boolean }
  default_generation_settings?: { n_ctx?: number, params?: Record<string, unknown> }
}

export interface OpenaiModel {
  id: string
  loaded: boolean | null // null = le serveur ne le dit pas
  capabilities: string[] // au sens d'Ollama : completion, tools, thinking, vision
  context: number | null
  parameters: Array<{ key: string, value: string }> // réglages par défaut du serveur (noms d'Ollama)
}

// Dernier /props reçu par serveur : Strata 0.1.89 répond 503 (« the engine is not running ») tant que son modèle est
// déchargé (0.1.84 répondait encore) — sans ce souvenir, outils et réflexion disparaîtraient des capacités.
const lastProps = new Map<string, ServerProps>();

async function serverProps(origin: string, apiKey?: string | null): Promise<ServerProps | null> {
  const props = await $fetch<ServerProps>(`${origin}/props`, { timeout: 3000, headers: authHeaders(apiKey) }).catch(() => null);
  if (props) lastProps.set(origin, props);
  return props ?? lastProps.get(origin) ?? null;
}

/**
 * /v1/models d'un serveur compatible OpenAI. Strata 0.1.89 n'y liste plus rien quand son modèle est déchargé
 * (0.1.84 le gardait en « unloaded ») : on reprend alors le modèle que donne son /health (`model`, `loaded`,
 * `max_context`), marqué déchargé — la requête suivante le recharge. Constaté le 21/12 après un « Décharger ».
 */
export async function openaiModelEntries(origin: string, apiKey?: string | null, timeout = 5000): Promise<OpenaiModelEntry[]> {
  const { data } = await $fetch<{ data: OpenaiModelEntry[] }>(`${origin}/v1/models`, { timeout, headers: authHeaders(apiKey) });
  if (data.length) return data;
  const health = await $fetch<{ service?: string, model?: string, loaded?: boolean, max_context?: number }>(
    `${origin}/health`, { timeout: 3000, headers: authHeaders(apiKey) }).catch(() => null);
  if (health?.service !== 'strata' || !health.model) return data;
  return [{ id: health.model, status: { value: health.loaded ? 'loaded' : 'unloaded' }, context_length: health.max_context }];
}

// --- Service en ligne (cloud, 28/12) ---
// Seul /models est commun à tous ; le reste (prix, modalités, réglages acceptés) dépend du service. OpenRouter en
// donne le plus : on en tire des indices pour l'onglet du fournisseur, jamais une vérité (chaque modèle reste à
// déclarer à la main).

async function cloudModelEntries(api: string, apiKey?: string | null, timeout = 8000): Promise<OpenaiModelEntry[]> {
  const { data } = await $fetch<{ data: OpenaiModelEntry[] }>(`${api}/models`, { timeout, headers: authHeaders(apiKey) });
  return Array.isArray(data) ? data : [];
}

export interface CloudAvailableModel {
  id: string
  context: number | null
  free: boolean | null        // null = le service ne donne pas ses prix
  hints: string[]             // capacités annoncées par le service (tools, vision), à confirmer
}

/** Modèles listés par un service en ligne, avec les indices qu'il donne (prix, outils, images). */
export async function cloudAvailableModels(provider: ProviderSetting): Promise<CloudAvailableModel[]> {
  const data = await cloudModelEntries(openaiApiBase(provider), provider.api_key);
  return data.map((m) => {
    const hints: string[] = [];
    if (m.supported_parameters?.includes('tools')) hints.push('tools');
    if (m.architecture?.input_modalities?.includes('image')) hints.push('vision');
    const prices = [m.pricing?.prompt, m.pricing?.completion].filter((v) => v != null);
    return {
      id: m.id,
      context: m.context_length ?? m.max_model_len ?? null,
      // gratuit si tous les prix connus sont nuls ; OpenRouter marque aussi ses variantes gratuites « :free »
      free: m.id.endsWith(':free') || (prices.length ? prices.every((v) => Number(v) === 0) : null),
      hints,
    };
  }).sort((a, b) => a.id.localeCompare(b.id));
}

async function serverVersion(origin: string, apiKey?: string | null): Promise<string | null> {
  return (await serverProps(origin, apiKey))?.build_info ?? null;
}

// réglages par défaut de /props (default_generation_settings.params) → noms d'Ollama, comme ceux d'un preset
const PROPS_SAMPLING = ['temperature', 'top_p', 'top_k', 'min_p', 'repeat_penalty'];

export async function openaiModels(provider: ProviderSetting): Promise<OpenaiModel[]> {
  if (provider.cloud) {
    // modèles choisis dans l'onglet du fournisseur, capacités déclarées ; sinon tout /models, en texte seul
    if (provider.models?.length) {
      return provider.models.map((m) => ({ id: m.id, loaded: null, capabilities: ['completion', ...m.capabilities], context: null, parameters: [] }));
    }
    return (await cloudModelEntries(openaiApiBase(provider), provider.api_key)).map((m) => ({
      id: m.id, loaded: null, capabilities: ['completion'], context: m.context_length ?? m.max_model_len ?? null, parameters: [],
    }));
  }
  const [data, props] = await Promise.all([
    openaiModelEntries(provider.url, provider.api_key),
    serverProps(provider.url, provider.api_key),
  ]);
  return data.map((m) => {
    const described = props && (props.model_alias ? props.model_alias === m.id : data.length === 1) ? props : null;
    const capabilities = ['completion'];
    if (described?.chat_template_caps?.supports_tools) capabilities.push('tools');
    if (described && ((described.chat_template ?? '').includes('enable_thinking') || described.chat_template_caps?.supports_reasoning_effort)) {
      capabilities.push('thinking');
    }
    if (m.architecture?.input_modalities?.includes('image') || described?.modalities?.vision) capabilities.push('vision');
    const params = described?.default_generation_settings?.params ?? {};
    return {
      id: m.id,
      loaded: m.status?.value ? m.status.value === 'loaded' : null,
      capabilities,
      context: m.context_length ?? m.max_model_len ?? m.meta?.n_ctx ?? described?.default_generation_settings?.n_ctx ?? null,
      parameters: PROPS_SAMPLING.filter((k) => typeof params[k] === 'number').map((k) => ({ key: k, value: String(params[k]) })),
    };
  });
}

export interface OpenaiConfig {
  version: string | null
  reachable: boolean
  models: OpenaiModel[]
  available?: CloudAvailableModel[] // service en ligne : tout ce que liste /models, pour choisir les modèles proposés
  chosen?: Array<{ id: string, capabilities: string[] }> // service en ligne : modèles choisis (vide = tous)
  api_base?: string
  container: { name: string, args: string[] | null, compose_dir: string | null, mounts: Array<{ source: string, destination: string, readonly: boolean }> } | null
}

/** Onglet d'un fournisseur compatible OpenAI (lecture seule) : version, modèles servis, conteneur. */
export async function getOpenaiConfig(provider: ProviderSetting): Promise<OpenaiConfig> {
  if (provider.cloud) {
    const available = await cloudAvailableModels(provider).catch(() => null);
    return {
      version: null,
      reachable: !!available,
      models: await openaiModels(provider).catch(() => []),
      available: available ?? [],
      chosen: provider.models ?? [],
      api_base: openaiApiBase(provider),
      container: null,
    };
  }
  const [models, version, info] = await Promise.all([
    openaiModels(provider).catch(() => null),
    serverVersion(provider.url, provider.api_key),
    provider.container ? readContainer(provider.container) : Promise.resolve(null),
  ]);
  return {
    version,
    reachable: !!models,
    models: models ?? [],
    container: provider.container
      ? { name: provider.container, args: info?.args ?? null, compose_dir: info?.compose_dir ?? null, mounts: info?.mounts ?? [] }
      : null,
  };
}

// --- Modèles en charge (partie 2, 18/12) --------------------------------------------------------
//
// Il n'existe pas d'API commune pour savoir quels modèles un serveur garde en mémoire (l'API OpenAI liste
// les modèles disponibles, pas les modèles chargés) : chaque type de fournisseur a son adaptateur. Ajouter un
// type = ajouter une entrée à LOADED_ADAPTERS ; un type sans adaptateur est simplement ignoré.

export interface ProviderLoadedModel {
  name: string
  provider: string        // id du fournisseur ('ollama' pour Ollama)
  provider_name: string
  status: 'loaded' | 'loading'
  size_vram: number | null // octets ; null = inconnu
  unloadable?: boolean     // false : le serveur ne sait pas décharger (compatible OpenAI) ; absent = oui
}

interface LoadedAdapter {
  list(provider: ProviderSetting): Promise<ProviderLoadedModel[]>
  unload(provider: ProviderSetting, name: string): Promise<void>
}

/**
 * VRAM occupée par chaque modèle de llama-server, par alias. En mode routeur, chaque modèle chargé tourne dans
 * son propre processus llama-server, lancé avec `--alias <preset>` : nvidia-smi donne la mémoire par processus
 * (PID vus depuis l'hôte), /proc/<pid>/cmdline donne l'alias. Vide si nvidia-smi est absent.
 */
async function gpuMemoryByAlias(): Promise<Map<string, number>> {
  const byAlias = new Map<string, number>();
  try {
    const { stdout } = await execFileAsync('nvidia-smi', ['--query-compute-apps=pid,used_memory', '--format=csv,noheader,nounits'], { timeout: 3000 });
    for (const line of stdout.trim().split('\n')) {
      const [pid, mib] = line.split(',').map((s) => s.trim());
      if (!pid || !mib) continue;
      try {
        const args = (await readFile(`/proc/${pid}/cmdline`, 'utf8')).split('\0');
        const i = args.indexOf('--alias');
        if (i >= 0 && args[i + 1]) byAlias.set(args[i + 1], (byAlias.get(args[i + 1]) ?? 0) + Number(mib) * 1024 ** 2);
      } catch { /* processus terminé entre-temps */ }
    }
  } catch { /* pas de GPU Nvidia */ }
  return byAlias;
}

/** VRAM occupée par les processus d'un conteneur (docker top → PID vus depuis l'hôte, nvidia-smi → mémoire) ; null si inconnue. */
async function gpuMemoryOfContainer(container: string): Promise<number | null> {
  try {
    const [{ stdout: top }, { stdout: smi }] = await Promise.all([
      execFileAsync('docker', ['top', container, '-o', 'pid'], { timeout: 3000 }),
      execFileAsync('nvidia-smi', ['--query-compute-apps=pid,used_memory', '--format=csv,noheader,nounits'], { timeout: 3000 }),
    ]);
    const pids = new Set(top.trim().split('\n').slice(1).map((l) => l.trim()));
    let mib = 0;
    for (const line of smi.trim().split('\n')) {
      const [pid, used] = line.split(',').map((x) => x.trim());
      if (pid && pids.has(pid)) mib += Number(used) || 0;
    }
    return mib ? mib * 1024 ** 2 : null;
  } catch {
    return null; // pas de Docker, de conteneur ou de GPU Nvidia
  }
}

// --- Strata : déchargement (20/12) ---
// Strata (serveur compatible OpenAI, un seul modèle) a ses propres adresses de contrôle, hors de l'API OpenAI :
// POST /unload (« give the GPU back now », ?wait=<s> attend la fin d'une requête en cours au lieu de répondre
// « busy ») et POST /load ; corps JSON obligatoire (protection contre les formulaires d'autres sites), clé API.
// Après /unload, la requête suivante recharge le modèle toute seule (mesuré : 0,9 s pour décharger, 3,7 Go rendus ;
// ~10,6 s pour recharger qwen4-35b-a3b-gsq-rco-iq2_s). Reconnu à /health → "service": "strata".
async function isStrata(provider: ProviderSetting): Promise<boolean> {
  if (provider.cloud) return false;
  try {
    const health = await $fetch<{ service?: string }>(`${provider.url}/health`, { timeout: 3000, headers: authHeaders(provider.api_key) });
    return health?.service === 'strata';
  } catch {
    return false;
  }
}

async function strataUnload(provider: ProviderSetting): Promise<void> {
  await $fetch(`${provider.url}/unload`, {
    method: 'POST', query: { wait: 60 }, body: {}, timeout: 70000,
    headers: { 'Content-Type': 'application/json', ...authHeaders(provider.api_key) },
  });
}

const LOADED_ADAPTERS: Record<ProviderType, LoadedAdapter> = {
  llamacpp: {
    async list(provider) {
      // /v1/models du routeur : état de chaque preset (unloaded / loading / loaded)
      const { data } = await $fetch<{ data: { id: string, status?: { value?: string } }[] }>(
        `${provider.url}/v1/models`, { timeout: 3000, headers: authHeaders(provider.api_key) });
      const active = data.filter((m) => m.status?.value === 'loaded' || m.status?.value === 'loading');
      if (!active.length) return [];
      const vram = await gpuMemoryByAlias();
      return active.map((m) => ({
        name: m.id,
        provider: provider.id,
        provider_name: provider.name,
        status: m.status!.value as 'loaded' | 'loading',
        size_vram: vram.get(m.id) ?? null,
      }));
    },
    async unload(provider, name) {
      await $fetch(`${provider.url}/models/unload`, {
        method: 'POST', body: { model: name }, timeout: 10000, headers: authHeaders(provider.api_key),
      });
    },
  },
  // Compatible OpenAI : un modèle n'est connu « chargé » que si /v1/models le dit (status, extension de llama-server
  // que Strata reprend) ; un serveur qui ne le dit pas n'apparaît pas. L'API OpenAI n'a pas de déchargement : seul
  // Strata en a un à lui (voir strataUnload()) ; pour les autres, unloadable: false.
  openai: {
    async list(provider) {
      if (provider.cloud) return []; // service en ligne : rien sur la carte graphique de cette machine
      const { data } = await $fetch<{ data: OpenaiModelEntry[] }>(
        `${provider.url}/v1/models`, { timeout: 3000, headers: authHeaders(provider.api_key) });
      const active = data.filter((m) => m.status?.value === 'loaded' || m.status?.value === 'loading');
      if (!active.length) return [];
      // un seul modèle chargé : toute la mémoire GPU du conteneur est la sienne
      const [vram, unloadable] = await Promise.all([
        active.length === 1 && provider.container ? gpuMemoryOfContainer(provider.container) : Promise.resolve(null),
        isStrata(provider),
      ]);
      return active.map((m) => ({
        name: m.id,
        provider: provider.id,
        provider_name: provider.name,
        status: m.status!.value as 'loaded' | 'loading',
        size_vram: vram,
        unloadable,
      }));
    },
    async unload(provider) {
      if (!(await isStrata(provider))) {
        throw new Error(`${provider.name} ne sait pas décharger un modèle (API OpenAI) : arrêter son serveur`);
      }
      await strataUnload(provider);
    },
  },
};

/** Modèles en charge d'un fournisseur ajouté ([] si son type n'a pas d'adaptateur). Lève une erreur s'il ne répond pas. */
export function listProviderLoaded(provider: ProviderSetting): Promise<ProviderLoadedModel[]> {
  return LOADED_ADAPTERS[provider.type]?.list(provider) ?? Promise.resolve([]);
}

export async function unloadProviderModel(provider: ProviderSetting, name: string): Promise<void> {
  const adapter = LOADED_ADAPTERS[provider.type];
  if (!adapter) throw new Error(`Déchargement non pris en charge pour le type ${provider.type}`);
  await adapter.unload(provider, name);
}
