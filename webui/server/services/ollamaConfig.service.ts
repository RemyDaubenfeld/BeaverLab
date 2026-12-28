import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { platform } from 'node:os';

const execFileAsync = promisify(execFile);

// --- Configuration du serveur Ollama (variables OLLAMA_*) ---------------------------------------
//
// Ollama lit sa configuration dans ses variables d'environnement, celles du PROCESSUS OLLAMA — pas
// celles du serveur Nitro. Selon l'installation, on les lit :
//   1. Docker  : `docker inspect` du conteneur (OLLAMA_DOCKER_CONTAINER, défaut « ollama ») — cas de cette machine
//   2. systemd : `systemctl show ollama -p Environment`
//   3. sinon   : la dernière ligne « server config » des logs d'Ollama n'est pas accessible ici sans source de
//               logs ; on retombe sur les valeurs par défaut d'Ollama.
//
// ⚠️ L'environnement d'un conteneur contient souvent bien d'autres choses (ici REDIS_PASSWORD, variables
// AnythingLLM…) : on ne garde QUE les variables Ollama connues ci-dessous, jamais l'environnement entier.

export interface OllamaVariable {
  name: string
  value: string | null // valeur définie, ou null = non définie (valeur par défaut d'Ollama)
  default: string
  description: string
  file_value?: string | null // valeur dans ollama.env (peut différer de value tant que le conteneur n'est pas recréé)
  editable?: boolean
}

export interface OllamaConfig {
  source: 'docker' | 'systemd' | 'defaults'
  variables: OllamaVariable[]
  // variables OLLAMA_* définies mais inconnues d'Ollama (sans effet), ex. OLLAMA_NUM_GPU
  unknown: string[]
  // valeurs dérivées utilisées par l'estimation mémoire (ollama.service.ts)
  kv_cache_type: 'f16' | 'q8_0' | 'q4_0'
  kv_bytes_per_value: number
  default_num_ctx: number
  // fichier de variables modifiable depuis la WebUI (Docker Compose seulement), null = lecture seule
  env_file: string | null
  pending: string[] // variables modifiées dans env_file mais pas encore dans le conteneur
  env_file_names: string[] // variables présentes dans env_file (une inconnue peut y être retirée)
}

// Variables lues par le serveur Ollama 0.31 (liste de sa ligne de log « server config ») qui comptent pour
// cette WebUI, avec leur défaut et leur effet
const KNOWN: Array<Omit<OllamaVariable, 'value'>> = [
  { name: 'OLLAMA_KV_CACHE_TYPE', default: 'f16', description: 'Format du KV cache (mémoire du contexte) : f16 (2 octets par valeur), q8_0 (≈ 1, divise sa taille par 2), q4_0 (≈ 0,56). Nécessite la flash attention, sinon ignoré.' },
  { name: 'OLLAMA_FLASH_ATTENTION', default: 'false', description: 'Flash attention : calcul de l\'attention plus économe en mémoire. Requis pour compresser le KV cache.' },
  { name: 'OLLAMA_CONTEXT_LENGTH', default: '4096', description: 'Contexte par défaut des modèles dont le modelfile ne fixe pas num_ctx (0 = défaut d\'Ollama, 4096).' },
  { name: 'OLLAMA_KEEP_ALIVE', default: '5m', description: 'Durée pendant laquelle un modèle reste chargé après sa dernière utilisation.' },
  { name: 'OLLAMA_MAX_LOADED_MODELS', default: '3 × nb de GPU', description: 'Nombre maximal de modèles chargés en mémoire en même temps.' },
  { name: 'OLLAMA_NUM_PARALLEL', default: '1', description: 'Requêtes traitées en parallèle par modèle (chacune réserve son propre KV cache).' },
  { name: 'OLLAMA_GPU_OVERHEAD', default: '0', description: 'Mémoire GPU (octets) laissée libre par Ollama en plus de sa marge habituelle.' },
  { name: 'OLLAMA_SCHED_SPREAD', default: 'false', description: 'Répartir un modèle sur tous les GPU au lieu d\'en remplir un au maximum.' },
  { name: 'OLLAMA_LOAD_TIMEOUT', default: '5m', description: 'Délai maximal de chargement d\'un modèle avant abandon.' },
  { name: 'OLLAMA_MAX_QUEUE', default: '512', description: 'Nombre maximal de requêtes en attente.' },
  { name: 'OLLAMA_HOST', default: '127.0.0.1:11434', description: 'Adresse d\'écoute du serveur Ollama.' },
  { name: 'OLLAMA_MODELS', default: '~/.ollama/models', description: 'Dossier des modèles.' },
  { name: 'OLLAMA_NOPRUNE', default: 'false', description: 'Ne pas supprimer au démarrage les fichiers de modèles inutilisés.' },
  { name: 'OLLAMA_DEBUG', default: 'false', description: 'Logs détaillés.' },
];
// variables lues par Ollama mais sans intérêt ici (on ne les signale pas comme inconnues)
const IGNORED = new Set([
  'OLLAMA_ORIGINS', 'OLLAMA_NOHISTORY', 'OLLAMA_NO_CLOUD', 'OLLAMA_REMOTES', 'OLLAMA_VULKAN', 'OLLAMA_EDITOR',
  'OLLAMA_GO_TEMPLATE', 'OLLAMA_IGPU_ENABLE', 'OLLAMA_LLM_LIBRARY', 'OLLAMA_MAX_TRANSFER_STREAMS',
  'OLLAMA_DEBUG_LOG_REQUESTS', 'OLLAMA_MULTIUSER_CACHE', 'OLLAMA_NEW_ENGINE', 'OLLAMA_INTEL_GPU',
]);

// Octets par valeur du KV cache selon son format. q8_0 / q4_0 stockent des paquets de 32 valeurs avec une
// échelle de 2 octets : 34/32 et 18/32. Vérifié sur qwen3:8b en contexte 32k (q8_0) : estimé 7,62 Go,
// réel 7,56 Go (avec f16 : 9,83 Go estimés, +30 %).
const KV_BYTES: Record<OllamaConfig['kv_cache_type'], number> = { f16: 2, q8_0: 34 / 32, q4_0: 18 / 32 };

const CONTAINER = () => process.env.OLLAMA_DOCKER_CONTAINER || 'ollama';

// Docker Compose du conteneur (étiquettes posées par compose) : sert à recréer le conteneur après modification
interface ComposeInfo { dir: string, files: string[], service: string }
let compose: ComposeInfo | null = null;

async function readDockerEnv(): Promise<Record<string, string> | null> {
  try {
    const { stdout } = await execFileAsync('docker', ['inspect', '-f', '{{json .Config.Env}}\n{{json .Config.Labels}}', CONTAINER()], { timeout: 3000 });
    const [envLine, labelsLine] = stdout.trim().split('\n');
    const list: string[] = JSON.parse(envLine!);
    const labels: Record<string, string> = JSON.parse(labelsLine ?? '{}') ?? {};
    const dir = labels['com.docker.compose.project.working_dir'];
    const service = labels['com.docker.compose.service'];
    compose = dir && service ? { dir, service, files: (labels['com.docker.compose.project.config_files'] ?? '').split(',').filter(Boolean) } : null;
    return Object.fromEntries(list.map((kv) => [kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)]));
  } catch {
    compose = null;
    return null; // pas de Docker, ou pas de conteneur de ce nom
  }
}

// --- Fichier de variables modifiable (17/12) ------------------------------------------------------
//
// Sur cette machine, le service « ollama » du docker-compose charge ollama.env (env_file), qui ne contient QUE
// des variables OLLAMA_* : la WebUI peut l'écrire sans jamais toucher aux fichiers qui contiennent des secrets
// (.env des autres services). Chemin : OLLAMA_ENV_FILE, sinon ollama.env à côté du docker-compose.
// Une modification ne compte qu'après avoir recréé le conteneur (docker compose up) : docker restart garde
// l'ancien environnement.

// Variables qu'on ne propose pas de modifier : les changer couperait la WebUI d'Ollama (adresse, dossier des modèles)
const READ_ONLY = new Set(['OLLAMA_HOST', 'OLLAMA_MODELS']);

const BOOL = /^(0|1|true|false)$/i;
const DURATION = /^-?\d+(\.\d+)?(ms|s|m|h)?$/; // 30m, 1h, 0, -1 (Go time.ParseDuration ou nombre de secondes)
const int = (min: number, max: number) => (v: string) => /^\d+$/.test(v) && Number(v) >= min && Number(v) <= max;
const VALIDATORS: Record<string, { ok: (v: string) => boolean, hint: string }> = {
  OLLAMA_KV_CACHE_TYPE: { ok: (v) => ['f16', 'q8_0', 'q4_0'].includes(v), hint: 'f16, q8_0 ou q4_0' },
  OLLAMA_FLASH_ATTENTION: { ok: (v) => BOOL.test(v), hint: '0/1 ou true/false' },
  OLLAMA_SCHED_SPREAD: { ok: (v) => BOOL.test(v), hint: '0/1 ou true/false' },
  OLLAMA_NOPRUNE: { ok: (v) => BOOL.test(v), hint: '0/1 ou true/false' },
  OLLAMA_DEBUG: { ok: (v) => BOOL.test(v), hint: '0/1 ou true/false' },
  OLLAMA_CONTEXT_LENGTH: { ok: int(0, 1048576), hint: 'nombre de tokens (0 à 1048576)' },
  OLLAMA_NUM_PARALLEL: { ok: int(1, 64), hint: 'entier de 1 à 64' },
  OLLAMA_MAX_LOADED_MODELS: { ok: int(1, 32), hint: 'entier de 1 à 32' },
  OLLAMA_MAX_QUEUE: { ok: int(1, 100000), hint: 'entier positif' },
  OLLAMA_GPU_OVERHEAD: { ok: int(0, 1e12), hint: 'nombre d\'octets (ex. 200000000 = 200 Mo)' },
  OLLAMA_KEEP_ALIVE: { ok: (v) => DURATION.test(v), hint: 'durée : 5m, 1h, 0 (tout de suite), -1 (jamais)' },
  OLLAMA_LOAD_TIMEOUT: { ok: (v) => DURATION.test(v), hint: 'durée : 5m, 10m…' },
};
export const EDITABLE_VARIABLES = KNOWN.map((k) => k.name).filter((n) => !READ_ONLY.has(n));

function envFilePath(): string | null {
  if (process.env.OLLAMA_ENV_FILE) return process.env.OLLAMA_ENV_FILE;
  if (!compose) return null;
  const path = join(compose.dir, 'ollama.env');
  return existsSync(path) ? path : null;
}

// « NOM=valeur » du fichier (seulement les OLLAMA_* : rien d'autre n'est lu)
const ENV_LINE = /^\s*(OLLAMA_\w+)\s*=(.*)$/;
function readEnvFile(path: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of readFileSync(path, 'utf-8').split('\n')) {
    const m = ENV_LINE.exec(line);
    if (m) values[m[1]!] = m[2]!.trim();
  }
  return values;
}

const fail = (message: string) => {
  throw createError({ statusCode: 400, statusMessage: message });
};

/** Modifie ollama.env : { NOM: valeur | null } (null = ligne retirée, Ollama reprend sa valeur par défaut) */
export async function updateOllamaEnv(changes: Record<string, unknown>): Promise<void> {
  await getOllamaConfig(); // lit le conteneur (compose) si ce n'est pas déjà fait
  const path = envFilePath();
  if (!path) fail('Pas de fichier ollama.env : configuration en lecture seule');
  const current = readEnvFile(path!);
  const entries = Object.entries(changes ?? {});
  if (!entries.length) return;
  for (const [name, value] of entries) {
    // retirer : toute variable OLLAMA_* du fichier (ex. une variable inconnue d'Ollama) ; modifier : liste fermée
    if (value === null) {
      if (!(name in current)) fail(`${name} n'est pas dans ollama.env`);
      continue;
    }
    if (!EDITABLE_VARIABLES.includes(name)) fail(`${name} ne se modifie pas depuis la WebUI`);
    if (typeof value !== 'string' || !/^[\x21-\x7e]{1,200}$/.test(value)) fail(`Valeur invalide pour ${name}`);
    const v = VALIDATORS[name];
    if (v && !v.ok(value as string)) fail(`Valeur invalide pour ${name} : ${v.hint}`);
  }

  const lines = readFileSync(path!, 'utf-8').split('\n');
  for (const [name, value] of entries) {
    const i = lines.findIndex((l) => ENV_LINE.exec(l)?.[1] === name);
    if (value === null) {
      // la ligne, ses commentaires collés au-dessus (s'ils sont précédés d'une ligne vide) et une ligne vide après
      let start = i;
      while (start > 0 && /^\s*#/.test(lines[start - 1]!)) start--;
      if (start > 0 && lines[start - 1]!.trim() !== '') start = i;
      const end = lines[i + 1]?.trim() === '' ? i + 2 : i + 1;
      lines.splice(start, end - start);
    } else if (i >= 0) {
      lines[i] = `${name}=${value}`;
    } else {
      // nouvelle variable : ajoutée à la fin avec sa description
      while (lines.length && lines[lines.length - 1]!.trim() === '') lines.pop();
      const desc = KNOWN.find((k) => k.name === name)?.description;
      lines.push('', ...(desc ? [`# ${desc} (ajoutée par la WebUI)`] : []), `${name}=${value}`, '');
    }
  }
  copyFileSync(path!, `${path}.bak`);
  writeFileSync(path!, lines.join('\n'), 'utf-8');
  cache = null;
}

/** Recrée le conteneur d'Ollama pour appliquer ollama.env (les modèles chargés sont déchargés) */
export async function applyOllamaEnv(): Promise<void> {
  await getOllamaConfig();
  if (!compose || !envFilePath()) fail('Conteneur Ollama non géré par Docker Compose : impossible d\'appliquer depuis la WebUI');
  const args = ['compose', '--project-directory', compose!.dir, ...compose!.files.flatMap((f) => ['-f', f]),
    'up', '-d', '--no-deps', '--force-recreate', compose!.service];
  try {
    await execFileAsync('docker', args, { timeout: 120_000 });
  } catch (e) {
    // stderr de docker compose (ex. « env file … not found ») : ne contient pas de valeurs de variables
    const msg = String((e as { stderr?: string }).stderr ?? '').trim().split('\n').pop();
    throw createError({ statusCode: 500, statusMessage: `Échec de docker compose${msg ? ` : ${msg}` : ''}` });
  } finally {
    cache = null;
  }
}

async function readSystemdEnv(): Promise<Record<string, string> | null> {
  if (platform() !== 'linux') return null;
  try {
    // « Environment=OLLAMA_HOST=0.0.0.0 OLLAMA_KEEP_ALIVE=30m » (vide si le service n'existe pas)
    const { stdout } = await execFileAsync('systemctl', ['show', 'ollama', '-p', 'Environment', '-p', 'LoadState'], { timeout: 3000 });
    if (!/LoadState=loaded/.test(stdout)) return null;
    const line = /^Environment=(.*)$/m.exec(stdout)?.[1] ?? '';
    return Object.fromEntries(
      line.split(/\s+/).filter((kv) => kv.includes('=')).map((kv) => [kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)])
    );
  } catch {
    return null;
  }
}

const isTrue = (v: string | null | undefined) => !!v && /^(1|true|yes|on)$/i.test(v.trim());

function buildConfig(source: OllamaConfig['source'], env: Record<string, string>): OllamaConfig {
  const path = source === 'docker' ? envFilePath() : null;
  const file = path ? readEnvFile(path) : null;
  const variables = KNOWN.map((k) => ({
    ...k, value: env[k.name] ?? null,
    ...(file ? { file_value: file[k.name] ?? null, editable: !READ_ONLY.has(k.name) } : {}),
  }));
  // différences fichier ↔ conteneur, sur les OLLAMA_* seulement
  const pending = file
    ? [...new Set([...Object.keys(file), ...Object.keys(env).filter((n) => n.startsWith('OLLAMA_'))])]
        .filter((n) => (file[n] ?? null) !== (env[n] ?? null)).sort()
    : [];
  const known = new Set(KNOWN.map((k) => k.name));
  const unknown = Object.keys(env).filter((n) => n.startsWith('OLLAMA_') && !known.has(n) && !IGNORED.has(n)).sort();

  // le format du KV cache n'est appliqué qu'avec la flash attention (sinon Ollama reste en f16)
  const requested = (env.OLLAMA_KV_CACHE_TYPE ?? 'f16').toLowerCase();
  const kvType: OllamaConfig['kv_cache_type'] =
    isTrue(env.OLLAMA_FLASH_ATTENTION) && (requested === 'q8_0' || requested === 'q4_0') ? requested : 'f16';

  const ctx = Number(env.OLLAMA_CONTEXT_LENGTH);
  return {
    source,
    variables,
    unknown,
    kv_cache_type: kvType,
    kv_bytes_per_value: KV_BYTES[kvType],
    default_num_ctx: Number.isInteger(ctx) && ctx > 0 ? ctx : 4096,
    env_file: path,
    pending,
    env_file_names: file ? Object.keys(file) : [],
  };
}

// La configuration ne change qu'au redémarrage d'Ollama : cache d'une minute
let cache: { at: number; promise: Promise<OllamaConfig> } | null = null; // vidé après une modification
const TTL_MS = 60_000;

export function getOllamaConfig(): Promise<OllamaConfig> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.promise;
  const promise = (async () => {
    const docker = await readDockerEnv();
    if (docker) return buildConfig('docker', docker);
    const systemd = await readSystemdEnv();
    if (systemd) return buildConfig('systemd', systemd);
    return buildConfig('defaults', {});
  })();
  cache = { at: Date.now(), promise };
  return promise;
}
