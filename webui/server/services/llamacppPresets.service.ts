import { access, copyFile, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { $fetch } from 'ofetch';
import { getOllamaUrl, getSettings, type ProviderSetting } from './settings.service';
import { authHeaders, readContainer, type ContainerInfo } from './providers.service';
import { quantization, readGgufInfo, type GgufInfo } from './gguf.service';

const execFileAsync = promisify(execFile);

// --- Presets llama.cpp générés depuis les modèles d'Ollama (étape 4bis, partie 4, 17/12) ----------
//
// Un seul stockage : le dossier de modèles d'Ollama, monté en lecture seule dans le conteneur llama-server.
// Chaque modèle d'Ollama qui génère du texte a son preset dans models.ini (fichier de l'hôte, la WebUI tourne
// sur l'hôte : elle l'écrit directement même si le conteneur le monte en lecture seule).
//
// Règles de synchronisation (syncPresets) :
//  - le lien entre un preset et un modèle d'Ollama est le BLOB (`model = /ollama/sha256-…`), pas le nom : un
//    preset écrit à la main pour un modèle d'Ollama est reconnu et gardé tel quel (nom, commentaires, réglages) ;
//  - un blob d'Ollama sans preset → section ajoutée en fin de fichier (un preset par blob : copies et
//    renommages d'un même modèle partagent le leur) ; exclus : modèles sans « completion » (embedding) et le juge ;
//  - un preset dont le blob n'appartient plus à aucun modèle d'Ollama → section supprimée (elle était cassée) ;
//  - rien n'est supprimé si Ollama ne répond pas ou ne liste aucun modèle ;
//  - GGUF posés à la main dans le dossier monté en /models (~/.llamacpp/models, ajouté le 22/12) : même principe,
//    le lien est le CHEMIN du fichier (`model = /models/<fichier>`) ; un fichier sans preset → section ajoutée
//    (valeurs lues dans l'en-tête GGUF, gguf.service.ts) ; un preset dont le fichier n'existe plus → supprimé (jamais
//    si le dossier est illisible). Un GGUF découpé (-00001-of-0000N) n'a qu'un preset, sur sa 1re partie (llama.cpp
//    trouve les suivantes) ; ignorés : projecteurs de vision (mmproj), imatrix, modèles d'embedding ;
//  - les presets pointant ailleurs et la section [*] ne sont jamais touchés ;
//  - une copie models.ini.bak est faite avant chaque écriture.
// llama-server ne relit models.ini qu'au démarrage : redémarrage à la demande (restartContainer).

// ─── Lecture / écriture du fichier INI en gardant tout le reste (commentaires, ordre, lignes vides) ────

interface IniSection {
  name: string
  header: number // index de la ligne « [nom] »
  start: number // première ligne de la section, commentaires collés au-dessus compris
  end: number // ligne suivant la dernière de la section (exclue)
}

function parseIni(text: string): { lines: string[], sections: IniSection[] } {
  const lines = text.split('\n');
  const headers = lines.map((l, i) => (/^\s*\[([^\]]+)\]\s*$/.exec(l) ? i : -1)).filter((i) => i >= 0);
  const sections = headers.map((header) => {
    let start = header;
    while (start > 0 && /^\s*;/.test(lines[start - 1]!)) start--; // commentaires collés au-dessus de l'en-tête
    // une section s'arrête à la première ligne vide (ou au prochain en-tête) : ce qui suit une ligne vide
    // (ex. un exemple commenté en fin de fichier) ne lui appartient pas
    let end = header + 1;
    while (end < lines.length && lines[end]!.trim() !== '' && !/^\s*\[/.test(lines[end]!)) end++;
    return { name: /^\s*\[([^\]]+)\]/.exec(lines[header]!)![1]!.trim(), header, start, end };
  });
  return { lines, sections };
}

const KEY_LINE = /^\s*([\w-]+)\s*=\s*(.*?)\s*(;.*)?$/;

function sectionValues(lines: string[], s: IniSection): Record<string, string> {
  const values: Record<string, string> = {};
  for (let i = s.header + 1; i < s.end; i++) {
    const m = KEY_LINE.exec(lines[i]!);
    if (m && !/^\s*;/.test(lines[i]!)) values[m[1]!] = m[2]!;
  }
  return values;
}

// ─── Où sont les fichiers ───────────────────────────────────────────────────────────────────────

export interface PresetsLocation {
  file: string // models.ini sur l'hôte
  ollamaDir: string | null // chemin, dans le conteneur, du dossier des blobs d'Ollama (ex. /ollama)
  local: { host: string, container: string } | null // dossier des GGUF propres à llama.cpp (monté en /models)
}

/** Fichier de presets (volume monté sur --models-preset) et dossier des blobs d'Ollama dans le conteneur */
export function presetsLocation(info: ContainerInfo): PresetsLocation | null {
  const args = info.args ?? [];
  const i = args.indexOf('--models-preset');
  const target = i >= 0 ? args[i + 1] : undefined;
  const file = info.mounts.find((m) => m.destination === target)?.source;
  if (!file) return null;
  const ollama = info.mounts.find((m) => /\/models\/blobs\/?$/.test(m.source));
  // même convention que l'onglet du fournisseur (describeMounts) : le dossier de modèles est monté en /models
  const local = info.mounts.find((m) => m.destination.replace(/\/$/, '') === '/models' && m.source !== file);
  return {
    file,
    ollamaDir: ollama ? ollama.destination.replace(/\/$/, '') : null,
    local: local ? { host: local.source.replace(/\/$/, ''), container: '/models' } : null,
  };
}

// ─── Modèles d'Ollama ───────────────────────────────────────────────────────────────────────────

interface OllamaModelInfo {
  name: string
  size: number
  blob: string | null // « sha256-… » (fichier du modèle)
  projector: string | null // « sha256-… » du projecteur d'images (modèle vision), pour `mmproj`
  completion: boolean
  capabilities: string[] // capacités d'Ollama (completion, tools, thinking, vision…) : reprises par le preset jumeau
  moe: boolean
  blocks: number | null
  sampling: Record<string, string> // clés llama-server (temp, top-k…) reprises des paramètres du modèle
}

// clés de /api/show (« parameters ») → clés de models.ini
const SAMPLING_KEYS: Record<string, string> = {
  temperature: 'temp', top_k: 'top-k', top_p: 'top-p', min_p: 'min-p', repeat_penalty: 'repeat-penalty',
};

const showCache = new Map<string, OllamaModelInfo>(); // par digest : /api/show n'est appelé qu'une fois par version

async function ollamaModels(): Promise<OllamaModelInfo[]> {
  // erreur → exception : surtout pas une liste vide, qui ferait supprimer tous les presets
  const { models } = await $fetch<{ models: Array<{ name: string, digest: string, size: number }> }>(getOllamaUrl('/api/tags'), { timeout: 5000 });
  return Promise.all(models.map(async (m) => {
    const cached = showCache.get(m.digest);
    if (cached) return { ...cached, name: m.name };
    const show = await $fetch<{ modelfile?: string, parameters?: string, capabilities?: string[], model_info?: Record<string, unknown> }>(
      getOllamaUrl('/api/show'), { method: 'POST', body: { model: m.name }, timeout: 10000 });
    // 1er FROM : le modèle ; 2e : le projecteur d'images (la ligne DRAFT, elle, est un modèle brouillon)
    const [from, projector] = [...(show.modelfile ?? '').matchAll(/^FROM\s+(\S+)/gm)].map((x) => x[1]!);
    const info = show.model_info ?? {};
    const num = (suffix: string) => {
      const key = Object.keys(info).find((k) => k.endsWith(suffix));
      return key && typeof info[key] === 'number' ? (info[key] as number) : null;
    };
    const sampling: Record<string, string> = {};
    for (const line of (show.parameters ?? '').split('\n')) {
      const [k, v] = line.trim().split(/\s+/, 2);
      if (k && v && SAMPLING_KEYS[k]) sampling[SAMPLING_KEYS[k]!] = v;
    }
    const result: OllamaModelInfo = {
      name: m.name, size: m.size,
      blob: from && /sha256-[0-9a-f]{64}$/.test(from) ? basename(from) : null,
      projector: projector && /sha256-[0-9a-f]{64}$/.test(projector) && show.capabilities?.includes('vision') ? basename(projector) : null,
      completion: (show.capabilities ?? []).includes('completion'),
      capabilities: show.capabilities ?? [],
      moe: (num('.expert_count') ?? 0) > 0,
      blocks: num('.block_count'),
      sampling,
    };
    showCache.set(m.digest, result);
    return result;
  }));
}

// ─── GGUF propres à llama.cpp (dossier monté en /models) ───────────────────────────────────────────────

export interface LocalGguf {
  file: string // nom du fichier (1re partie s'il est découpé)
  path: string // chemin dans le conteneur (valeur de « model = » du preset)
  size: number // octets, toutes parties comprises
  parts: number
  info: GgufInfo
  quantization: string | null
  capabilities: string[] // completion, + tools / thinking d'après le chat template
}

const SPLIT = /-(\d{5})-of-(\d{5})\.gguf$/i;

/** GGUF du dossier local, un par modèle. Lève une erreur si le dossier est illisible (rien ne sera supprimé). */
async function localGgufs(local: { host: string, container: string }): Promise<LocalGguf[]> {
  const names = (await readdir(local.host)).filter((f) => /\.gguf$/i.test(f));
  const out: LocalGguf[] = [];
  for (const file of names.sort()) {
    if (/mmproj|imatrix/i.test(file)) continue;
    const split = SPLIT.exec(file);
    if (split && split[1] !== '00001') continue; // parties suivantes : comptées avec la 1re
    let info: GgufInfo;
    try {
      info = await readGgufInfo(join(local.host, file));
    } catch {
      continue; // pas lisible (téléchargement en cours…) : réessayé à la prochaine synchronisation
    }
    if ((info.type && info.type !== 'model') || info.pooling) continue; // projecteur, adaptateur, embedding
    const partNames = split ? names.filter((f) => f.replace(SPLIT, '') === file.replace(SPLIT, '') && SPLIT.test(f)) : [file];
    let size = 0;
    for (const p of partNames) size += (await stat(join(local.host, p)).catch(() => ({ size: 0 }))).size;
    const capabilities = ['completion'];
    if (info.template_tools) capabilities.push('tools');
    if (info.template_thinking) capabilities.push('thinking');
    out.push({
      file, path: `${local.container}/${file}`, size, parts: partNames.length, info,
      quantization: quantization(file, info), capabilities,
    });
  }
  return out;
}

const tilde = (p: string) => (p.startsWith(homedir()) ? `~${p.slice(homedir().length)}` : p);

function newLocalSection(g: LocalGguf, name: string, hostDir: string): string[] {
  const lines = [
    `; ${g.file} (${(g.size / 1e9).toFixed(1).replace('.', ',')} Go) — ${AUTO_MARK} le ${today()}, supprimé avec le fichier dans ${tilde(hostDir)}`,
    `[${name}]`,
    `model = ${g.path}`,
  ];
  if ((g.info.expert_count ?? 0) > 0 && g.info.block_count) {
    lines.push(`n-cpu-moe = ${g.info.block_count}  ; MoE : tous les experts en RAM (valeur sûre) — à baisser pour en mettre sur le GPU`);
  } else {
    lines.push('n-gpu-layers = auto  ; dense : llama-server place sur le GPU ce qui y tient');
  }
  return lines;
}

// « hf.co/openbmb/MiniCPM5-15B-A2.5B-GGUF:Q8_0 » → « minicpm5-15b-a2.5b-q8-0 »
function presetName(model: string, taken: Set<string>): string {
  const base = model.replace(/^hf\.co\/[^/]+\//, '').replace(/:latest$/, '').replace(/-gguf\b/i, '')
    .toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^-+|-+$/g, '') || 'modele';
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base}-${n}`;
  taken.add(name);
  return name;
}

const today = () => new Date().toLocaleDateString('fr-FR');
const AUTO_MARK = 'ajouté automatiquement par la WebUI';

function newSection(model: OllamaModelInfo, name: string, ollamaDir: string): string[] {
  const lines = [
    `; ${model.name} (${(model.size / 1e9).toFixed(1).replace('.', ',')} Go) — ${AUTO_MARK} le ${today()}, supprimé avec le modèle dans Ollama`,
    `[${name}]`,
    `model = ${ollamaDir}/${model.blob}`,
  ];
  if (model.moe && model.blocks) {
    lines.push(`n-cpu-moe = ${model.blocks}  ; MoE : tous les experts en RAM (valeur sûre) — à baisser pour en mettre sur le GPU`);
  } else {
    // [*] impose n-gpu-layers = 999 (pensé pour les MoE) : un dense plus gros que la VRAM ne se chargerait pas.
    // « auto » laisse llama-server mettre sur le GPU ce qui y tient (--fit, actif par défaut)
    lines.push('n-gpu-layers = auto  ; dense : llama-server place sur le GPU ce qui y tient');
  }
  for (const [k, v] of Object.entries(model.sampling)) lines.push(`${k} = ${v}`);
  return lines;
}

// ─── Écritures sérialisées (synchronisation et modifications ne s'entremêlent pas) ───────────────

let queue: Promise<unknown> = Promise.resolve();
function serialized<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

async function writeIni(file: string, lines: string[]): Promise<void> {
  await copyFile(file, `${file}.bak`).catch(() => undefined);
  await writeFile(file, lines.join('\n'), 'utf-8');
}

// ─── Synchronisation ────────────────────────────────────────────────────────────────────────────

export interface SyncResult {
  at: string
  added: string[] // presets ajoutés (nom)
  removed: string[] // presets supprimés (nom)
  error?: string
}

const lastSync = new Map<string, SyncResult>(); // par fournisseur
export const getLastSync = (providerId: string) => lastSync.get(providerId) ?? null;

export function syncPresets(provider: ProviderSetting): Promise<SyncResult> {
  return serialized(async () => {
    const result: SyncResult = { at: new Date().toISOString(), added: [], removed: [] };
    try {
      if (!provider.container) throw new Error('aucun conteneur renseigné pour ce fournisseur');
      const info = await readContainer(provider.container);
      if (!info) throw new Error(`conteneur « ${provider.container} » introuvable`);
      const where = presetsLocation(info);
      if (!where) throw new Error('fichier de presets introuvable (--models-preset sans volume monté)');
      if (!where.ollamaDir && !where.local) throw new Error('ni le dossier des modèles d\'Ollama ni un dossier /models ne sont montés dans le conteneur');

      const { lines, sections } = parseIni(await readFile(where.file, 'utf-8'));
      const taken = new Set(sections.map((s) => s.name));
      const modelOf = (s: IniSection) => sectionValues(lines, s).model ?? '';
      const toRemove: IniSection[] = [];
      const toAdd: string[][] = [];
      const errors: string[] = [];

      // 1. Modèles d'Ollama (lien par blob). Ollama injoignable : cette partie est sautée, pas le reste
      const models = where.ollamaDir ? await ollamaModels().catch((e) => { errors.push(`Ollama : ${e instanceof Error ? e.message : e}`); return null; }) : null;
      if (where.ollamaDir && models) {
        const judges = new Set([getSettings().default_judge, 'benchmark-judge:latest']); // l'ancien juge n'est pas à tester non plus
        const allBlobs = new Set(models.map((m) => m.blob).filter(Boolean));
        const prefix = `${where.ollamaDir}/`;
        const presetBlob = (s: IniSection) => (modelOf(s).startsWith(prefix) ? modelOf(s).slice(prefix.length) : null);

        // suppressions : presets vers un blob d'Ollama qui n'existe plus (jamais si Ollama ne liste rien)
        if (models.length) toRemove.push(...sections.filter((s) => s.name !== '*' && presetBlob(s) && !allBlobs.has(presetBlob(s)!)));
        // ajouts : un preset par blob, pour les modèles qui génèrent du texte (pas l'embedding, pas le juge)
        const covered = new Set(sections.map(presetBlob).filter(Boolean));
        for (const m of [...models].sort((a, b) => a.name.localeCompare(b.name))) {
          if (!m.blob || !m.completion || judges.has(m.name) || covered.has(m.blob)) continue;
          covered.add(m.blob);
          const name = presetName(m.name, taken);
          toAdd.push(newSection(m, name, where.ollamaDir));
          result.added.push(name);
        }
      }

      // 2. GGUF propres à llama.cpp (lien par chemin). Dossier illisible : rien n'est touché
      if (where.local) {
        const local = where.local;
        const files = await localGgufs(local).catch((e) => { errors.push(`${local.host} : ${e instanceof Error ? e.message : e}`); return null; });
        if (files) {
          const prefix = `${local.container}/`;
          for (const s of sections) {
            const model = modelOf(s);
            if (s.name === '*' || !model.startsWith(prefix)) continue;
            // existence vérifiée sur le disque (pas dans la liste) : un preset écrit à la main vers un sous-dossier est gardé
            const exists = await access(join(local.host, model.slice(prefix.length))).then(() => true, () => false);
            if (!exists) toRemove.push(s);
          }
          const covered = new Set(sections.map(modelOf));
          for (const g of files) {
            if (covered.has(g.path)) continue;
            const name = presetName(g.file.replace(SPLIT, '').replace(/\.gguf$/i, ''), taken);
            toAdd.push(newLocalSection(g, name, local.host));
            result.added.push(name);
          }
        }
      }
      if (errors.length) result.error = errors.join(' ; ');

      if (toRemove.length || toAdd.length) {
        let out = [...lines];
        for (const s of [...toRemove].sort((a, b) => b.start - a.start)) {
          // la section, ses commentaires collés au-dessus et les lignes vides qui la suivent
          let end = s.end;
          while (end < out.length && out[end]!.trim() === '') end++;
          out.splice(s.start, end - s.start);
          result.removed.push(s.name);
        }
        while (out.length && out[out.length - 1]!.trim() === '') out.pop();
        for (const block of toAdd) out.push('', ...block);
        out.push('');
        await writeIni(where.file, out);
      }
    } catch (e) {
      result.error = e instanceof Error ? e.message : String(e);
    }
    lastSync.set(provider.id, result);
    return result;
  });
}

/** Synchronise tous les fournisseurs llama.cpp qui ont un conteneur (appelé quand la liste d'Ollama change) */
let pending: ReturnType<typeof setTimeout> | null = null;
export function scheduleSyncAll(): void {
  if (pending) clearTimeout(pending);
  pending = setTimeout(() => {
    pending = null;
    for (const p of getSettings().providers ?? []) {
      if (p.type === 'llamacpp' && p.container) void syncPresets(p);
    }
  }, 2000); // regroupe les changements rapprochés (renommage = création puis suppression)
}

// ─── Lecture pour l'onglet du fournisseur, et modification d'un preset ──────────────────────────

export interface FilePreset {
  name: string
  values: Record<string, string> // réglages écrits dans la section du preset
  auto: boolean // ajouté par la synchronisation
  ollama_models: string[] // modèles d'Ollama qui utilisent ce blob
  local_file: string | null // GGUF du dossier /models lu par ce preset (sinon null)
  images: boolean | null // projecteur d'images chargé (mmproj) ; null : le modèle n'en a pas
}

export interface PresetsFile {
  file: string
  common: Record<string, string> // section [*], héritée par tous les presets
  presets: FilePreset[]
  modified_after_start: boolean // models.ini modifié depuis le démarrage du conteneur : redémarrer pour appliquer
}

export async function readPresetsFile(provider: ProviderSetting, info: ContainerInfo): Promise<PresetsFile | null> {
  const where = presetsLocation(info);
  if (!where) return null;
  const [text, models, fileStat, started] = await Promise.all([
    readFile(where.file, 'utf-8'),
    ollamaModels().catch(() => []),
    stat(where.file),
    execFileAsync('docker', ['inspect', '-f', '{{.State.StartedAt}}', provider.container!], { timeout: 3000 })
      .then(({ stdout }) => new Date(stdout.trim())).catch(() => null),
  ]);
  const { lines, sections } = parseIni(text);
  const byBlob = new Map<string, string[]>();
  for (const m of models) if (m.blob) byBlob.set(m.blob, [...(byBlob.get(m.blob) ?? []), m.name]);
  const withProjector = new Set(models.filter((m) => m.projector).map((m) => m.blob));
  const common = sections.find((s) => s.name === '*');
  return {
    file: where.file,
    common: common ? sectionValues(lines, common) : {},
    presets: sections.filter((s) => s.name !== '*').map((s) => {
      const values = sectionValues(lines, s);
      const blob = where.ollamaDir && values.model?.startsWith(`${where.ollamaDir}/`) ? values.model.slice(where.ollamaDir.length + 1) : null;
      return {
        name: s.name,
        values,
        auto: lines.slice(s.start, s.header).some((l) => l.includes(AUTO_MARK)),
        ollama_models: blob ? byBlob.get(blob) ?? [] : [],
        images: values.mmproj ? true : withProjector.has(blob) ? false : null,
        local_file: where.local && values.model?.startsWith(`${where.local.container}/`) ? values.model.slice(where.local.container.length + 1) : null,
      };
    }),
    modified_after_start: !!started && fileStat.mtime > started,
  };
}

// réglages modifiables depuis la WebUI, avec leur validation
const EDITABLE: Record<string, (v: string) => boolean> = {
  'n-cpu-moe': (v) => /^\d{1,3}$/.test(v),
  'n-gpu-layers': (v) => /^(\d{1,3}|auto|all)$/.test(v),
  'ctx-size': (v) => /^\d{3,7}$/.test(v) && +v >= 512,
  'ubatch-size': (v) => /^\d{2,5}$/.test(v) && +v >= 32,
  'batch-size': (v) => /^\d{2,5}$/.test(v) && +v >= 32,
  parallel: (v) => /^\d{1,2}$/.test(v) && +v >= 1,
  temp: (v) => /^\d+(\.\d+)?$/.test(v) && +v <= 2,
  'top-k': (v) => /^\d{1,4}$/.test(v),
  'top-p': (v) => /^\d+(\.\d+)?$/.test(v) && +v <= 1,
  'min-p': (v) => /^\d+(\.\d+)?$/.test(v) && +v <= 1,
  'repeat-penalty': (v) => /^\d+(\.\d+)?$/.test(v) && +v <= 3,
};
export const EDITABLE_KEYS = Object.keys(EDITABLE);

/** Section d'un preset telle qu'écrite dans models.ini, et ses réglages effectifs ([*] compris) : réglage automatique */
export async function readPreset(info: ContainerInfo, preset: string): Promise<{ where: PresetsLocation, common: Record<string, string>, own: Record<string, string> } | null> {
  const where = presetsLocation(info);
  if (!where) return null;
  const { lines, sections } = parseIni(await readFile(where.file, 'utf-8'));
  const section = sections.find((s) => s.name === preset && s.name !== '*');
  if (!section) return null;
  const common = sections.find((s) => s.name === '*');
  return { where, common: common ? sectionValues(lines, common) : {}, own: sectionValues(lines, section) };
}

/** Change les réglages d'un preset. `changes` : clé → valeur, ou null pour retirer la clé (héritée de [*]).
 *  `notes` : clé → commentaire de fin de ligne (résultat d'un réglage automatique), écrit par le serveur seulement. */
export function updatePreset(provider: ProviderSetting, info: ContainerInfo, preset: string, changes: Record<string, string | null>, notes: Record<string, string> = {}, fromServer = false): Promise<void> {
  return serialized(async () => {
    for (const [k, v] of Object.entries(changes)) {
      if (IMAGE_KEYS.includes(k) && fromServer) continue;
      if (!EDITABLE[k]) throw createError({ statusCode: 400, statusMessage: `Réglage non modifiable : ${k}` });
      if (v !== null && !EDITABLE[k]!(String(v).trim())) throw createError({ statusCode: 400, statusMessage: `Valeur invalide pour ${k} : ${v}` });
    }
    const where = presetsLocation(info);
    if (!where) throw createError({ statusCode: 409, statusMessage: 'Fichier de presets introuvable' });
    const { lines, sections } = parseIni(await readFile(where.file, 'utf-8'));
    const s = sections.find((x) => x.name === preset && x.name !== '*');
    if (!s) throw createError({ statusCode: 404, statusMessage: `Preset inconnu : ${preset}` });

    const out = [...lines];
    let end = s.end;
    for (const [key, raw] of Object.entries(changes)) {
      const value = raw === null ? null : String(raw).trim();
      const line = `${key} = ${value}${notes[key] ? `  ; ${notes[key]}` : ''}`;
      const idx = out.slice(s.header + 1, end).findIndex((l) => !/^\s*;/.test(l) && KEY_LINE.exec(l)?.[1] === key);
      if (idx >= 0) {
        const at = s.header + 1 + idx;
        const current = KEY_LINE.exec(out[at]!)!;
        if (value === null) {
          out.splice(at, 1);
          end--;
        } else if (current[2] !== value || notes[key]) {
          // nouvelle valeur : le commentaire de la ligne (ex. résultat d'un balayage) décrivait l'ancienne, il part
          out[at] = line;
        }
      } else if (value !== null) {
        out.splice(end, 0, line);
        end++;
      }
    }
    await writeIni(where.file, out);
  });
}

const IMAGE_KEYS = ['mmproj', 'no-mmproj-offload'];

/** Active ou coupe les images d'un preset. Le chemin du projecteur vient d'Ollama, jamais de la page.
 *  Projecteur gardé sur le processeur : aucune VRAM prise (les réglages du preset restent bons), en échange d'une lecture
 *  plus lente — mesuré le 30/12 : ~4 s par image pour gemma4:e2b, ~30 s pour Qwen4 35B (1 200 tokens). */
export async function setPresetImages(provider: ProviderSetting, info: ContainerInfo, preset: string, on: boolean): Promise<void> {
  if (!on) return updatePreset(provider, info, preset, { mmproj: null, 'no-mmproj-offload': null }, {}, true);
  const found = await readPreset(info, preset);
  if (!found) throw createError({ statusCode: 404, statusMessage: `Preset inconnu : ${preset}` });
  const projector = (await ollamaModels()).find((m) => m.projector && m.blob === basename(found.own.model ?? ''))?.projector;
  if (!projector || !found.where.ollamaDir) throw createError({ statusCode: 409, statusMessage: 'Pas de projecteur d\'images pour ce modèle dans Ollama' });
  await updatePreset(provider, info, preset, { mmproj: `${found.where.ollamaDir}/${projector}`, 'no-mmproj-offload': 'true' }, {}, true);
}

/** Redémarre le conteneur (llama-server relit models.ini ; le modèle chargé est déchargé) */
export async function restartContainer(container: string): Promise<void> {
  await execFileAsync('docker', ['restart', container], { timeout: 60000 });
}

// --- Presets proposés au Benchmark (partie 3 de l'étape 4bis, 18/12) -------------------------------------------
//
// Liste mixte de l'onglet Tests : les presets de llama-server, sous le nom de leurs résultats (« llama.cpp/<preset> »).
// Leurs capacités (outils, vision, réflexion) servent à ne proposer que les tests possibles ; les demander à
// llama-server (/props?model=…) CHARGERAIT chaque preset : on prend celles du modèle d'Ollama qui a le même fichier
// (blob, lu dans la ligne de commande du preset). Preset sans jumeau (GGUF hors d'Ollama) : « completion » seule —
// le script Python vérifie de toute façon les vraies capacités au chargement et écarte les tests impossibles.

export interface BenchmarkPreset {
  name: string               // « llama.cpp/<preset> » : nom passé au script et clé des résultats
  preset: string
  ollama_model: string | null
  capabilities: string[]
  context: number | null      // ctx-size du preset : le contexte de toutes ses requêtes (chat : jauge de contexte)
  parameters: Array<{ key: string, value: string }> // sampling du preset, noms d'Ollama (chat : « valeur du preset »)
}

// arguments de lancement d'un preset (status.args de /v1/models) → réglages, avec les noms d'Ollama
const PRESET_SAMPLING_ARGS: Record<string, string> = {
  '--temperature': 'temperature', '--temp': 'temperature', '--top-k': 'top_k', '--top-p': 'top_p',
  '--min-p': 'min_p', '--repeat-penalty': 'repeat_penalty',
};

export async function benchmarkPresets(provider: ProviderSetting): Promise<BenchmarkPreset[]> {
  const { data } = await $fetch<{ data: Array<{ id: string, status?: { args?: string[] }, architecture?: { input_modalities?: string[] } }> }>(
    `${provider.url}/v1/models`, { timeout: 5000, headers: authHeaders(provider.api_key) });
  const byBlob = new Map<string, OllamaModelInfo>();
  try {
    for (const m of await ollamaModels()) if (m.blob && !byBlob.has(m.blob)) byBlob.set(m.blob, m);
  } catch {
    // Ollama injoignable : presets sans jumeau
  }
  // GGUF du dossier /models : capacités lues dans leur chat template (pas de jumeau dans Ollama)
  const byPath = new Map<string, LocalGguf>();
  try {
    const where = provider.container ? presetsLocation((await readContainer(provider.container))!) : null;
    if (where?.local) for (const g of await localGgufs(where.local)) byPath.set(g.path, g);
  } catch {
    // conteneur ou dossier illisible : « completion » seule
  }
  return data.map((m) => {
    const args = m.status?.args ?? [];
    const i = args.indexOf('--model');
    const twin = i >= 0 && args[i + 1] ? byBlob.get(basename(args[i + 1]!)) : undefined;
    const local = i >= 0 && args[i + 1] ? byPath.get(args[i + 1]!) : undefined;
    const ctx = args.indexOf('--ctx-size');
    const parameters = args.flatMap((a, j) =>
      PRESET_SAMPLING_ARGS[a] && args[j + 1] !== undefined ? [{ key: PRESET_SAMPLING_ARGS[a]!, value: args[j + 1]! }] : []);
    return {
      name: `llama.cpp/${m.id}`,
      preset: m.id,
      ollama_model: twin?.name ?? null,
      capabilities: [
        ...(twin?.capabilities?.length ? twin.capabilities : local?.capabilities ?? ['completion']).filter((c) => c !== 'vision' && c !== 'audio'),
        // images et son : seulement si le preset charge un projecteur (mmproj) — le jumeau d'Ollama, lui, a toujours le sien
        ...(m.architecture?.input_modalities?.includes('image') || args.includes('--mmproj') ? ['vision'] : []),
        ...(m.architecture?.input_modalities?.includes('audio') ? ['audio'] : []),
      ],
      context: ctx >= 0 && Number(args[ctx + 1]) > 0 ? Number(args[ctx + 1]) : null,
      parameters,
    };
  });
}

// --- GGUF propres à llama.cpp dans l'onglet Modèles (22/12) ----------------------------------------------------
//
// L'onglet Modèles liste les modèles d'Ollama ; les GGUF posés à la main dans le dossier /models de llama.cpp n'y
// sont pas. Cette liste les ajoute (section « llama.cpp seulement »), avec ce qu'en dit leur en-tête, leur preset
// et son nom de résultat au benchmark (« llama.cpp/<preset> », pour la note). Un changement dans le dossier
// (fichier ajouté, retiré, téléchargement terminé) déclenche la synchronisation des presets.

export interface LocalModel {
  file: string
  size: number
  parts: number
  architecture: string | null
  size_label: string | null
  quantization: string | null
  context_length: number | null
  block_count: number | null
  expert_count: number | null
  expert_used_count: number | null
  capabilities: string[]
  preset: string | null // preset de models.ini qui lit ce fichier (null : synchronisation pas encore passée)
  result_name: string | null // « llama.cpp/<preset> » : clé de ses résultats au comparatif
  in_server: boolean // preset connu de llama-server (sinon : redémarrer llama-server pour le voir)
}

export interface LocalModelsGroup {
  provider: string
  provider_name: string
  folder: string | null // dossier sur l'hôte, avec ~
  models: LocalModel[]
  error?: string
}

const folderPrints = new Map<string, string>(); // empreinte du dossier par fournisseur : un changement → synchronisation

export async function localModels(provider: ProviderSetting): Promise<LocalModelsGroup> {
  const group: LocalModelsGroup = { provider: provider.id, provider_name: provider.name, folder: null, models: [] };
  try {
    if (!provider.container) throw new Error('aucun conteneur renseigné pour ce fournisseur');
    const info = await readContainer(provider.container);
    if (!info) throw new Error(`conteneur « ${provider.container} » introuvable`);
    const where = presetsLocation(info);
    if (!where?.local) return group; // pas de dossier /models monté : rien à lister
    group.folder = tilde(where.local.host);
    const files = await localGgufs(where.local);

    const print = files.map((g) => `${g.file}:${g.size}`).join('|');
    if (folderPrints.has(provider.id) && folderPrints.get(provider.id) !== print) void syncPresets(provider);
    folderPrints.set(provider.id, print);

    const { lines, sections } = parseIni(await readFile(where.file, 'utf-8'));
    const presetOf = new Map(sections.filter((s) => s.name !== '*').map((s) => [sectionValues(lines, s).model ?? '', s.name]));
    const served = await $fetch<{ data: Array<{ id: string }> }>(`${provider.url}/v1/models`, { timeout: 5000, headers: authHeaders(provider.api_key) })
      .then((r) => new Set(r.data.map((m) => m.id)), () => null);

    group.models = files.map((g) => {
      const preset = presetOf.get(g.path) ?? null;
      return {
        file: g.file, size: g.size, parts: g.parts,
        architecture: g.info.architecture, size_label: g.info.size_label, quantization: g.quantization,
        context_length: g.info.context_length, block_count: g.info.block_count,
        expert_count: g.info.expert_count, expert_used_count: g.info.expert_used_count,
        capabilities: g.capabilities,
        preset, result_name: preset ? `llama.cpp/${preset}` : null,
        in_server: !!preset && (served === null || served.has(preset)), // llama-server injoignable : pas d'alerte
      };
    });
  } catch (e) {
    group.error = e instanceof Error ? e.message : String(e);
  }
  return group;
}

/**
 * Supprime un GGUF du dossier /models (toutes ses parties), puis synchronise : son preset part avec lui.
 * `file` doit être un des fichiers listés (1re partie) : pas de chemin arbitraire.
 */
export async function deleteLocalModel(provider: ProviderSetting, file: string): Promise<{ removed: string[] }> {
  if (!provider.container) throw createError({ statusCode: 400, statusMessage: 'Aucun conteneur renseigné pour ce fournisseur' });
  const info = await readContainer(provider.container);
  const where = info ? presetsLocation(info) : null;
  if (!where?.local) throw createError({ statusCode: 409, statusMessage: 'Pas de dossier /models monté dans le conteneur' });
  const g = (await localGgufs(where.local)).find((x) => x.file === file);
  if (!g) throw createError({ statusCode: 404, statusMessage: `Fichier inconnu dans ${tilde(where.local.host)} : ${file}` });
  const names = (await readdir(where.local.host)).filter((f) =>
    g.parts > 1 ? SPLIT.test(f) && f.replace(SPLIT, '') === file.replace(SPLIT, '') : f === file);
  for (const f of names) await unlink(join(where.local.host, f));
  await syncPresets(provider); // le preset du fichier est supprimé (models.ini modifié : redémarrer llama-server)
  return { removed: names };
}
