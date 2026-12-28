import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { ProviderSetting } from './settings.service';
import { authHeaders } from './providers.service';

const execFileAsync = promisify(execFile);

// --- Strata : réglages et catalogue de modèles (20/12) ------------------------------------------
//
// Strata (fournisseur « compatible OpenAI », conteneur Docker) se règle par des variables d'environnement lues par
// le script de démarrage de son image (/opt/strata/entrypoint.sh) : FAMILY, MODEL, CONTEXT, KV, STRATA_SET…
// Comme pour Ollama (ollamaConfig.service.ts), elles sont dans un fichier à part, strata.env, chargé par le
// docker-compose (env_file) : la WebUI l'écrit sans toucher au docker-compose, où reste la clé API (API_KEY).
// Une modification ne compte qu'après avoir RECRÉÉ le conteneur (docker compose up --force-recreate).
//
// ⚠️ Strata enregistre ces réglages dans son preset « docker » (/data) : retirer une variable ne remet pas la valeur
// par défaut, le preset garde la dernière. On affiche donc aussi ce que le preset utilise (« en service »).
// ⚠️ Les sorties JSON de `strata launch` contiennent la clé API (settings.api_key) : on n'en garde que des champs
// choisis, jamais l'objet entier.

export interface StrataVariable {
  name: string
  label: string
  description: string
  options?: string[]          // valeurs possibles (liste) ; absent = texte libre, vérifié par `check`
  value: string | null        // dans le conteneur en service
  file_value: string | null   // dans strata.env (diffère de value tant que le conteneur n'est pas recréé)
  preset_value: string | null // ce que le preset « docker » utilise vraiment
}

export interface StrataConfig {
  env_file: string | null     // null : pas de strata.env à côté du docker-compose → lecture seule
  compose_dir: string | null
  variables: StrataVariable[]
  pending: string[]           // variables dont strata.env diffère du conteneur
  preset: { name: string, tuned_at: string | null } | null
}

interface VariableSpec {
  name: string
  label: string
  description: string
  options?: string[]
  check?: (v: string) => boolean
  hint?: string
  preset?: (p: StrataPreset) => string | null
}

interface StrataPreset {
  name: string
  family?: string | null
  model?: string | null
  context?: number | null
  kv?: string | null
  parallel?: number | null
  vision?: string | null
  drafting?: string | null
  draft_vocab?: string | null
  loop?: string | boolean | null
  tune?: string | null
  tuned_at?: string | null
  extra?: Record<string, string> | null
}

const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const BOOL01 = ['0', '1'];
// options de STRATA_SET : « clé=valeur » séparés par des espaces (`strata launch --set`)
const SET_TOKEN = /^[a-z][a-z0-9-]{0,40}=[\w.:/-]{1,60}$/;

// Liste fermée des variables modifiables (docs de l'image et STRATA.md de l'utilisateur). Jamais API_KEY,
// MODEL_PATH, PORT, PRESET… : les changer couperait la WebUI de Strata ou exposerait la clé.
const SPECS: VariableSpec[] = [
  { name: 'FAMILY', label: 'Famille', description: 'Famille du modèle (qwen4-35b-a3b, inkling-2-mini…). Plus simple : la fenêtre « Modèles Strata » de la page Modèles.',
    check: (v) => /^[a-z0-9][a-z0-9.-]{0,40}$/.test(v), hint: 'nom de famille en minuscules (ex. qwen4-35b-a3b)', preset: (p) => str(p.family) },
  { name: 'MODEL', label: 'Variante', description: 'Taille / quantification du modèle (GSQ-RCO-IQ2_S…). Une variante absente est téléchargée au démarrage.',
    check: (v) => /^[A-Za-z0-9][\w.-]{0,60}$/.test(v), hint: 'nom de variante (ex. GSQ-RCO-IQ2_S)', preset: (p) => str(p.model) },
  { name: 'CONTEXT', label: 'Contexte', description: 'Mémoire de conversation réservée : 32k, 64k, 128k, 256k ou un nombre de tokens. Plus bas = plus de VRAM pour les experts.',
    check: (v) => /^(\d{1,3}k|\d{4,7})$/i.test(v), hint: '32k, 64k… ou un nombre de tokens', preset: (p) => str(p.context) },
  { name: 'KV', label: 'Format du KV', description: 'Format de la mémoire de conversation : int8 (défaut), q4_0 (moitié d\'int8, un peu moins précis), k8v4 (entre les deux), fp16 (à éviter).',
    options: ['int8', 'q4_0', 'k8v4', 'fp16'], preset: (p) => str(p.kv) },
  { name: 'PARALLEL', label: 'Requêtes en parallèle', description: 'Requêtes traitées en même temps (1 à 8, ou auto). Rester à 1 sur une carte de 4 Go.',
    options: ['auto', '1', '2', '3', '4', '5', '6', '7', '8'], preset: (p) => str(p.parallel) },
  { name: 'VISION', label: 'Vision', description: 'Lecture d\'images : off, on, gpu, cpu (on télécharge le lecteur d\'images et prend de la mémoire).',
    options: ['off', 'on', 'gpu', 'cpu'], preset: (p) => str(p.vision) },
  { name: 'DRAFTING', label: 'Drafter', description: 'Devine les tokens suivants pour accélérer : auto, mtp, dflash2, off. Sur une carte pleine, comparer avec off.',
    options: ['auto', 'mtp', 'dflash2', 'off'], preset: (p) => str(p.drafting) },
  { name: 'DRAFT_VOCAB', label: 'Vocabulaire du drafter', description: 'Tokens que le drafter peut deviner : fr, en, latin, cjk, cyrillic (tous sauf cjk gardent l\'anglais et le code).',
    options: ['fr', 'en', 'latin', 'cjk', 'cyrillic'], preset: (p) => str(p.draft_vocab) },
  { name: 'LOOP', label: 'Loop', description: 'Loop (2 étapes), Qwen4-35B-A3B seulement : on / off.',
    options: ['on', 'off'], preset: (p) => (typeof p.loop === 'boolean' ? (p.loop ? 'on' : 'off') : str(p.loop)) },
  { name: 'TUNE', label: 'Réglage automatique', description: 'Strata mesure et règle ses options avancées au démarrage : quick (~20 min), thorough (jusqu\'à ~2 h), skip. Fait une fois par preset.',
    options: ['skip', 'quick', 'thorough'], preset: (p) => str(p.tune) },
  { name: 'RETUNE', label: 'Refaire le réglage', description: '1 : refaire le réglage automatique au prochain démarrage (preset déjà réglé).', options: BOOL01 },
  { name: 'STRATA_SET', label: 'Options du moteur', description: 'Options avancées « clé=valeur » séparées par des espaces : prefill=512, vram-reserve-mib=1536, kv-grow=1, spec=2, prompt-cache=6, ple-io=ram… Un nom inconnu n\'est qu\'un avertissement dans les logs : vérifier « en service ». Une option retirée reste dans le preset, et « clé=0 » ne l\'enlève pas (kv-grow=0 donne toujours --kv-grow) : pour l\'enlever, supprimer le preset (docker exec strata strata launch --delete-preset docker) puis Appliquer.',
    check: (v) => v.split(/\s+/).filter(Boolean).length <= 20 && v.split(/\s+/).filter(Boolean).every((t) => SET_TOKEN.test(t)),
    hint: 'options « clé=valeur » séparées par des espaces (ex. prefill=512 vram-reserve-mib=1536)',
    preset: (p) => (p.extra ? Object.entries(p.extra).map(([k, v]) => `${k.replace(/^--/, '')}=${v}`).join(' ') : null) },
  { name: 'STRATA_KV_GROW', label: 'KV à la demande', description: '1 : la mémoire de conversation ne prend que ce qui est utilisé, le reste va aux experts (comme kv-grow=1).', options: BOOL01 },
  { name: 'STRATA_PREFILL_CPU_SHARE', label: 'Aide du processeur', description: '0 : le processeur n\'aide plus la carte à lire les prompts courts (activé par défaut).', options: BOOL01 },
];
export const STRATA_VARIABLES = SPECS.map((s) => s.name);

const fail = (status: number, message: string): never => {
  throw createError({ statusCode: status, statusMessage: message });
};

/** Le fournisseur est-il un Strata géré ici ? Type compatible OpenAI avec un conteneur dont l'image est celle de
 *  Strata (lu par docker inspect : marche aussi pendant un redémarrage, quand le serveur ne répond pas). */
export async function isStrataProvider(provider: ProviderSetting | undefined): Promise<boolean> {
  if (!provider || provider.type !== 'openai' || !provider.container) return false;
  try {
    const { stdout } = await execFileAsync('docker', ['inspect', '-f', '{{.Config.Image}}', provider.container], { timeout: 3000 });
    return /strata/i.test(stdout);
  } catch {
    return false;
  }
}

/** Fournisseur Strata d'après l'id de la route, sinon 404 */
export async function requireStrata(id: string | undefined): Promise<ProviderSetting> {
  const { getProvider } = await import('./settings.service');
  const provider = getProvider(id ?? '');
  if (!(await isStrataProvider(provider))) fail(404, 'Fournisseur Strata inconnu (type compatible OpenAI avec le conteneur de Strata)');
  return provider!;
}

// --- Conteneur, docker-compose et preset ---

interface ComposeInfo { dir: string, files: string[], service: string }

async function inspect(container: string): Promise<{ env: Record<string, string>, compose: ComposeInfo | null } | null> {
  try {
    const { stdout } = await execFileAsync('docker', ['inspect', '-f', '{{json .Config.Env}}\n{{json .Config.Labels}}', container], { timeout: 3000 });
    const [envLine, labelsLine] = stdout.trim().split('\n');
    const list: string[] = JSON.parse(envLine!);
    const labels: Record<string, string> = JSON.parse(labelsLine ?? '{}') ?? {};
    const dir = labels['com.docker.compose.project.working_dir'];
    const service = labels['com.docker.compose.service'];
    // seulement les variables de la liste : l'environnement contient aussi API_KEY
    const env = Object.fromEntries(list.map((kv) => [kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)])
      .filter(([k]) => STRATA_VARIABLES.includes(k!)));
    return { env, compose: dir && service ? { dir, service, files: (labels['com.docker.compose.project.config_files'] ?? '').split(',').filter(Boolean) } : null };
  } catch {
    return null;
  }
}

/** `strata …` dans le conteneur ; renvoie stdout même quand la commande échoue (les erreurs JSON y sont). */
async function strataCli(container: string, args: string[], timeout = 30_000): Promise<string> {
  try {
    const { stdout } = await execFileAsync('docker', ['exec', container, 'strata', ...args], { timeout, maxBuffer: 4 * 1024 * 1024 });
    return stdout;
  } catch (e) {
    const out = (e as { stdout?: string }).stdout;
    if (out) return out;
    throw e;
  }
}

async function readPreset(container: string, name: string): Promise<StrataPreset | null> {
  try {
    const out = JSON.parse(await strataCli(container, ['launch', '--list-presets', '--output', 'json']));
    const p = (out?.presets ?? []).find((x: StrataPreset) => x.name === name);
    if (!p) return null;
    // champs choisis : jamais api_key / no_key
    const { family, model, context, kv, parallel, vision, drafting, draft_vocab, loop, tune, tuned_at, extra } = p;
    return { name, family, model, context, kv, parallel, vision, drafting, draft_vocab, loop, tune, tuned_at, extra };
  } catch {
    return null; // conteneur arrêté ou en démarrage
  }
}

// --- strata.env ---

const ENV_LINE = /^\s*([A-Z][A-Z0-9_]*)\s*=(.*)$/;
const unquote = (v: string) => v.trim().replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1');

function envFilePath(compose: ComposeInfo | null): string | null {
  if (!compose) return null;
  const path = join(compose.dir, 'strata.env');
  return existsSync(path) ? path : null;
}

/** Variables de la liste présentes dans strata.env (toute autre ligne, ex. une clé, est ignorée) */
function readEnvFile(path: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of readFileSync(path, 'utf-8').split('\n')) {
    const m = ENV_LINE.exec(line);
    if (m && STRATA_VARIABLES.includes(m[1]!)) values[m[1]!] = unquote(m[2]!);
  }
  return values;
}

export async function getStrataConfig(provider: ProviderSetting): Promise<StrataConfig> {
  if (!provider.container) fail(400, `${provider.name} n'a pas de conteneur Docker renseigné`);
  const info = await inspect(provider.container!);
  const path = envFilePath(info?.compose ?? null);
  const file = path ? readEnvFile(path) : {};
  const env = info?.env ?? {};
  const presetName = 'docker';
  const preset = info ? await readPreset(provider.container!, presetName) : null;
  const variables = SPECS.map((s) => ({
    name: s.name, label: s.label, description: s.description, ...(s.options ? { options: s.options } : {}),
    value: env[s.name] ?? null,
    file_value: path ? file[s.name] ?? null : null,
    preset_value: preset && s.preset ? s.preset(preset) : null,
  }));
  const pending = path ? STRATA_VARIABLES.filter((n) => (file[n] ?? null) !== (env[n] ?? null)) : [];
  return {
    env_file: path,
    compose_dir: info?.compose?.dir ?? null,
    variables,
    pending,
    preset: preset ? { name: presetName, tuned_at: preset.tuned_at ?? null } : null,
  };
}

function validate(name: string, value: unknown): string {
  const spec = SPECS.find((s) => s.name === name);
  if (!spec) fail(400, `${name} ne se modifie pas depuis la WebUI`);
  if (typeof value !== 'string' || !/^[\x20-\x7e]{1,500}$/.test(value) || !value.trim()) fail(400, `Valeur invalide pour ${name}`);
  const v = (value as string).trim().replace(/\s+/g, ' ');
  if (spec!.options && !spec!.options.includes(v)) fail(400, `Valeur invalide pour ${name} : ${spec!.options.join(', ')}`);
  if (spec!.check && !spec!.check(v)) fail(400, `Valeur invalide pour ${name} : ${spec!.hint}`);
  return v;
}

/** Modifie strata.env : { NOM: valeur | null } (null = ligne retirée ; le preset garde alors sa dernière valeur) */
export async function updateStrataEnv(provider: ProviderSetting, changes: Record<string, unknown>): Promise<void> {
  if (!provider.container) fail(400, `${provider.name} n'a pas de conteneur Docker renseigné`);
  const info = await inspect(provider.container!);
  const path = envFilePath(info?.compose ?? null);
  if (!path) fail(400, 'Pas de fichier strata.env à côté du docker-compose : réglages en lecture seule');
  const entries = Object.entries(changes ?? {}).map(([name, value]) => [name, value === null ? null : validate(name, value)] as const);
  if (!entries.length) return;
  for (const [name] of entries) if (!STRATA_VARIABLES.includes(name)) fail(400, `${name} ne se modifie pas depuis la WebUI`);

  const lines = readFileSync(path!, 'utf-8').split('\n');
  for (const [name, value] of entries) {
    const i = lines.findIndex((l) => ENV_LINE.exec(l)?.[1] === name);
    // docker compose (env_file) lit la valeur jusqu'au bout de la ligne : pas de guillemets à ajouter, même avec des espaces
    if (value === null) {
      // la ligne, et le commentaire que la WebUI a mis au-dessus en l'ajoutant
      if (i >= 0) lines.splice(i > 0 && /\(ajoutée par la WebUI\)\s*$/.test(lines[i - 1]!) ? i - 1 : i, i > 0 && /\(ajoutée par la WebUI\)\s*$/.test(lines[i - 1]!) ? 2 : 1);
    } else if (i >= 0) {
      lines[i] = `${name}=${value}`;
    } else {
      while (lines.length && lines[lines.length - 1]!.trim() === '') lines.pop();
      lines.push(`# ${SPECS.find((s) => s.name === name)!.label} (ajoutée par la WebUI)`, `${name}=${value}`, '');
    }
  }
  copyFileSync(path!, `${path}.bak`);
  writeFileSync(path!, lines.join('\n'), 'utf-8');
}

/** Recrée le conteneur pour appliquer strata.env (Strata redémarre : ~20 s, plus le téléchargement d'un nouveau modèle) */
export async function applyStrataEnv(provider: ProviderSetting): Promise<void> {
  if (!provider.container) fail(400, `${provider.name} n'a pas de conteneur Docker renseigné`);
  const info = await inspect(provider.container!);
  const compose = info?.compose;
  if (!compose || !envFilePath(compose)) fail(400, 'Conteneur non géré par docker compose avec strata.env : impossible d\'appliquer depuis la WebUI');
  const args = ['compose', '--project-directory', compose!.dir, ...compose!.files.flatMap((f) => ['-f', f]),
    'up', '-d', '--no-deps', '--force-recreate', compose!.service];
  try {
    await execFileAsync('docker', args, { timeout: 120_000 });
  } catch (e) {
    // dernière ligne de stderr de docker compose : pas de valeurs de variables
    const msg = String((e as { stderr?: string }).stderr ?? '').trim().split('\n').pop();
    fail(500, `Échec de docker compose${msg ? ` : ${msg}` : ''}`);
  }
}

// --- Catalogue des modèles (fenêtre « Modèles Strata » de la page Modèles) ---
//
// Strata ne fait tourner que SES versions des modèles. Pas de liste par famille dans sa ligne de commande, mais :
//   - `launch --plan --model xx` → toutes les variantes, familles mélangées ; `--family xx --model <variante qui
//     existe>` → « Families: a, b, … » ;
//   - une variante qui existe ailleurs mais pas dans la famille → « <famille> has no size X. It offers: a, b. » ;
//   - `launch --plan --output json --family F --model M` (≈ 2 s, ne télécharge rien) → titre, taille du téléchargement
//     et avertissements calculés pour CETTE machine (« may run slower », « does not fit », « not offered on an NVIDIA card »).
// Calculé une fois en arrière-plan (≈ 1 min, 4 plans à la fois), gardé dans .data/ avec la version de l'image.

export interface StrataVariant {
  model: string
  title: string
  download_gb: number | null
  download_text: string
  warnings: Array<{ kind: 'slower' | 'no_fit' | 'unavailable' | 'other', text: string }>
}
export interface StrataFamily { id: string, title: string, variants: StrataVariant[] }
export interface StrataCatalog { version: string | null, generated_at: string, families: StrataFamily[] }

const DATA_DIR = fileURLToPath(new URL('../../.data/', import.meta.url));
const catalogPath = (id: string) => join(DATA_DIR, `strata-catalog-${id}.json`);
const jobs = new Map<string, { done: number, total: number, error?: string }>();

const listAfter = (message: string, marker: string): string[] => {
  const i = message.indexOf(marker);
  return i < 0 ? [] : message.slice(i + marker.length).replace(/\.\s*$/, '').split(',').map((s) => s.trim()).filter(Boolean);
};

async function planJson(container: string, family: string, model: string): Promise<{ ok: boolean, plan?: any, error?: { message?: string } }> {
  return JSON.parse(await strataCli(container, ['launch', '--plan', '--no-tui', '--output', 'json', '--vision', 'off', '--family', family, '--model', model]));
}

function warningKind(text: string): StrataVariant['warnings'][number]['kind'] {
  if (/not offered on/i.test(text)) return 'unavailable';
  if (/does not fit/i.test(text)) return 'no_fit';
  if (/may run slower/i.test(text)) return 'slower';
  return 'other';
}

async function imageVersion(container: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('docker', ['exec', container, 'cat', '/opt/strata/terminal/VERSION'], { timeout: 5000 });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

async function buildCatalog(provider: ProviderSetting): Promise<void> {
  const container = provider.container!;
  const job = { done: 0, total: 0 } as { done: number, total: number, error?: string };
  jobs.set(provider.id, job);
  try {
    // Strata vérifie la variante avant la famille : d'abord la liste des variantes, puis celle des familles (avec une
    // variante qui existe)
    const modErr = await planJson(container, 'xx', 'xx');
    const allModels = listAfter(modErr.error?.message ?? '', 'Models:');
    const famErr = await planJson(container, 'xx', allModels[0] ?? 'xx');
    const families = listAfter(famErr.error?.message ?? '', 'Families:');
    if (!families.length || !allModels.length) throw new Error('Strata n\'a pas donné la liste de ses familles et variantes');

    // variantes de chaque famille : une variante d'ailleurs → « It offers: … » (essayer la suivante si la famille l'a)
    const pairs: Array<[string, string]> = [];
    for (const family of families) {
      for (const probe of allModels.slice(0, 6)) {
        const out = await planJson(container, family, probe);
        const offered = listAfter(out.error?.message ?? '', 'It offers:');
        if (offered.length) {
          offered.forEach((m) => pairs.push([family, m]));
          break;
        }
      }
    }

    job.total = pairs.length;
    const results = new Map<string, StrataVariant>();
    let next = 0;
    const worker = async () => {
      while (next < pairs.length) {
        const [family, model] = pairs[next++]!;
        try {
          const out = await planJson(container, family, model);
          const p = out.plan;
          // champs choisis seulement (le plan contient la clé API dans settings)
          results.set(`${family}\t${model}`, out.ok && p ? {
            model,
            title: String(p.model?.title ?? `${family} ${model}`),
            download_gb: typeof p.download?.gb === 'number' ? p.download.gb : null,
            download_text: String(p.download?.text ?? ''),
            warnings: (Array.isArray(p.warnings) ? p.warnings : []).map((t: unknown) => ({ kind: warningKind(String(t)), text: String(t) })),
          } : { model, title: `${family} ${model}`, download_gb: null, download_text: '', warnings: [{ kind: 'unavailable', text: out.error?.message ?? 'refusé par Strata' }] });
        } catch {
          // une variante en échec n'arrête pas le reste
        }
        job.done++;
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);

    const catalog: StrataCatalog = {
      version: await imageVersion(container),
      generated_at: new Date().toISOString(),
      families: families.map((id) => {
        const variants = pairs.filter(([f]) => f === id).map(([, m]) => results.get(`${id}\t${m}`)).filter((v): v is StrataVariant => !!v);
        // titre de la famille : celui d'une variante, sans le nom de la variante
        const title = variants.map((v) => v.title.endsWith(` ${v.model}`) ? v.title.slice(0, -v.model.length - 1) : null).find((t) => t && t !== id) ?? id;
        return { id, title, variants };
      }).filter((f) => f.variants.length),
    };
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(catalogPath(provider.id), JSON.stringify(catalog, null, 2) + '\n', 'utf-8');
    jobs.delete(provider.id);
  } catch (e) {
    job.error = (e as Error).message || 'échec du calcul du catalogue';
  }
}

function readCatalog(id: string): StrataCatalog | null {
  try {
    return JSON.parse(readFileSync(catalogPath(id), 'utf-8'));
  } catch {
    return null;
  }
}

/** Lance le calcul du catalogue en arrière-plan (sans effet s'il tourne déjà) */
export function startCatalog(provider: ProviderSetting): void {
  if (!provider.container) fail(400, `${provider.name} n'a pas de conteneur Docker renseigné`);
  const job = jobs.get(provider.id);
  if (job && !job.error) return;
  void buildCatalog(provider);
}

/** Catalogue (null tant qu'il n'a jamais été calculé), état du calcul, modèle en service et modèles installés */
export async function getCatalog(provider: ProviderSetting) {
  if (!provider.container) fail(400, `${provider.name} n'a pas de conteneur Docker renseigné`);
  const container = provider.container!;
  const [preset, installedOut, version] = await Promise.all([
    readPreset(container, 'docker'),
    strataCli(container, ['models', 'list']).catch(() => ''),
    imageVersion(container),
  ]);
  // « <id> present <id> » ; id = famille + « - » + variante en minuscules
  const installed = installedOut.split('\n').map((l) => l.trim().split(/\s+/)).filter((c) => c[1] === 'present').map((c) => c[0]!);
  const job = jobs.get(provider.id);
  return {
    catalog: readCatalog(provider.id),
    running: !!job && !job.error,
    progress: job ? { done: job.done, total: job.total } : null,
    error: job?.error ?? null,
    image_version: version,
    current: preset ? { family: preset.family ?? null, model: preset.model ?? null } : null,
    installed,
  };
}

/** Change le modèle de Strata : FAMILY/MODEL dans strata.env, puis recréation du conteneur (téléchargement au démarrage) */
export async function useStrataModel(provider: ProviderSetting, family: unknown, model: unknown): Promise<void> {
  const catalog = readCatalog(provider.id);
  const variant = catalog?.families.find((f) => f.id === family)?.variants.find((v) => v.model === model);
  if (!variant) fail(400, 'Variante absente du catalogue : le recalculer');
  if (variant!.warnings.some((w) => w.kind === 'unavailable')) fail(400, 'Cette variante n\'est pas utilisable sur cette carte graphique');
  const before = (await inspect(provider.container!))?.env ?? {};
  await updateStrataEnv(provider, { FAMILY: family, MODEL: model });
  if (before.FAMILY !== family || before.MODEL !== model) await setAsideSavedLaunch(provider.container!, `${before.FAMILY ?? ''}-${before.MODEL ?? ''}`);
  await applyStrataEnv(provider);
}

/**
 * Met de côté le lancement enregistré « docker » (/data/state/strata/launch/docker.json et docker.choices.json).
 * Il appartient au modèle d'avant : avec un autre, Strata refuse de démarrer (« The saved launch … belongs to X, not Y …
 * Run again with --name », code 6) et le conteneur redémarre en boucle — constaté le 21/12 avec Compact. Le script de
 * démarrage de l'image ne permet pas de donner ce --name : on renomme les fichiers (ils contiennent la clé API, d'où un
 * renommage et pas une copie ailleurs), Strata en écrit de nouveaux. --volumes-from : marche même si le conteneur
 * redémarre en boucle (docker exec y est refusé).
 */
async function setAsideSavedLaunch(container: string, previous: string): Promise<void> {
  const tag = previous.toLowerCase().replace(/[^a-z0-9._-]+/g, '_').slice(0, 80) || 'ancien';
  try {
    const { stdout: image } = await execFileAsync('docker', ['inspect', '-f', '{{.Config.Image}}', container], { timeout: 3000 });
    // nom de fichier passé en argument ($1), jamais collé dans la commande
    await execFileAsync('docker', ['run', '--rm', '--volumes-from', container, '--entrypoint', 'sh', image.trim(), '-c',
      'cd /data/state/strata/launch 2>/dev/null || exit 0; for f in docker.json docker.choices.json; do [ -f "$f" ] && mv -f "$f" "$f.$1.bak"; done; exit 0',
      'sh', tag], { timeout: 60_000 });
  } catch (e: any) {
    fail(500, `Impossible de mettre de côté le lancement enregistré de Strata : ${String(e?.stderr ?? e?.message ?? e).trim().split('\n').pop()}`);
  }
}

// --- État pendant un redémarrage (après « Appliquer » ou « Utiliser ») ---

const SECRET_IN_LINE = /\b(\w*(?:API_KEY|_TOKEN|KEY)[=:]\s*)\S+/gi;

/** Conteneur démarré ? modèle prêt ? dernière ligne des logs (téléchargement, chargement…), secrets masqués */
export async function getStrataStatus(provider: ProviderSetting) {
  const container = provider.container!;
  let state: string | null = null;
  let lastLine = '';
  try {
    const { stdout } = await execFileAsync('docker', ['inspect', '-f', '{{.State.Status}}', container], { timeout: 3000 });
    state = stdout.trim();
    const logs = await execFileAsync('docker', ['logs', '--tail', '5', container], { timeout: 3000 });
    const lines = `${logs.stdout}\n${logs.stderr}`.split('\n').map((l) => l.trim()).filter(Boolean);
    lastLine = (lines.pop() ?? '').replace(SECRET_IN_LINE, '$1••••').slice(0, 300);
  } catch {
    // pas de conteneur
  }
  let ready = false;
  let model: string | null = null;
  try {
    const health = await $fetch<{ loaded?: boolean, model?: string }>(`${provider.url}/health`, { timeout: 3000, headers: authHeaders(provider.api_key) });
    ready = true; // le serveur répond (son modèle peut être déchargé : il se recharge à la requête)
    model = health?.model ?? null;
  } catch {
    // serveur pas encore prêt
  }
  return { state, ready, model, last_line: lastLine };
}
