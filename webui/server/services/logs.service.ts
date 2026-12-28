import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, statSync, openSync, closeSync, readSync } from 'node:fs';
import { watch, type FSWatcher } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';
import { getSettings, getProvider, type ProviderType } from './settings.service';

const execFileAsync = promisify(execFile);

// Historique envoyé à l'ouverture de la page. ~80 % des lignes d'Ollama sont des requêtes HTTP (le polling de
// la WebUI, masqué par défaut côté page) : avec 200 lignes il ne restait parfois aucune ligne utile.
const INITIAL_LINES = 1000;
const INITIAL_BYTES = 200_000; // équivalent approximatif pour la source « fichier » (~200 octets par ligne)

// Une ligne envoyée à la page : texte brut, ou texte + niveau quand la source le donne (journal du système)
// (journaux du système : niveau d'origine, et catégorie pour celui de Windows : journal Système ou Application)
export type LogLine = string | { line: string; level: 'error' | 'warn' | 'info' | 'debug'; category?: string };

export type LogEmitter = {
  source: 'docker' | 'journalctl' | 'eventlog' | 'oslog' | 'file';
  onLine: (cb: (line: LogLine) => void) => void;
  stop: () => void;
};

async function dockerContainerRunning(name: string): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync('docker', ['inspect', '-f', '{{.State.Running}}', name], { timeout: 3000 });
    return stdout.trim() === 'true';
  } catch {
    return false;
  }
}

async function journalctlUnitExists(unit: string): Promise<boolean> {
  if (platform() !== 'linux') return false;
  try {
    await execFileAsync('journalctl', ['-u', unit, '-n', '1', '--no-pager'], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

function defaultLogFilePath(): string {
  if (platform() === 'win32') {
    return join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'Ollama', 'server.log');
  }
  return join(homedir(), '.ollama', 'logs', 'server.log');
}

// `transform` : réécrit chaque ligne avant envoi (masquage des secrets, mise en forme), null = ligne ignorée
function startProcessSource(
  source: 'docker' | 'journalctl' | 'eventlog' | 'oslog',
  command: string,
  args: string[],
  transform: (line: string) => LogLine | null = (l) => l,
): LogEmitter {
  const proc = spawn(command, args);
  const listeners: Array<(line: LogLine) => void> = [];
  // lignes arrivées avant que la page écoute (erreur de lancement immédiate…) : gardées pour le premier abonné
  let early: LogLine[] | null = [];
  const send = (line: LogLine) => (early ? early.push(line) : listeners.forEach((cb) => cb(line)));
  // un morceau lu peut couper une ligne en deux : la fin incomplète attend le morceau suivant
  // (stdout et stderr séparément : leurs morceaux s'entrelacent)
  const makeEmitter = () => {
    let rest = '';
    return (buf: Buffer) => {
      const parts = (rest + buf.toString('utf8')).split(/\r?\n/);
      rest = parts.pop() ?? '';
      for (const raw of parts) {
        if (!raw) continue;
        const line = transform(raw);
        if (line != null) send(line);
      }
    };
  };
  proc.stdout?.on('data', makeEmitter());
  proc.stderr?.on('data', makeEmitter());
  // programme introuvable (docker, journalctl, powershell.exe, log…) : sans ce gestionnaire, l'erreur ferait tomber le serveur
  proc.on('error', (err) => send({ line: `Impossible de lancer ${command} : ${err.message}`, level: 'error' }));
  return {
    source,
    onLine: (cb) => {
      listeners.push(cb);
      early?.forEach((l) => cb(l));
      early = null;
    },
    stop: () => proc.kill(),
  };
}

function startFileTailSource(filePath: string): LogEmitter {
  const listeners: Array<(line: LogLine) => void> = [];
  let position = 0;
  try {
    position = statSync(filePath).size;
  } catch {
    position = 0;
  }

  const initialChunkSize = Math.min(position, INITIAL_BYTES);
  const startPos = position - initialChunkSize;
  let pendingInitial: string[] = [];
  if (initialChunkSize > 0) {
    const fd = openSync(filePath, 'r');
    const initialBuf = Buffer.alloc(initialChunkSize);
    readSync(fd, initialBuf, 0, initialChunkSize, startPos);
    closeSync(fd);
    pendingInitial = initialBuf.toString('utf8').split(/\r?\n/).filter(Boolean);
  }

  let watcher: FSWatcher;
  try {
    watcher = watch(filePath, { persistent: true }, () => {
      try {
        const newSize = statSync(filePath).size;
        if (newSize < position) {
          position = 0;
        }
        if (newSize > position) {
          const fd = openSync(filePath, 'r');
          const len = newSize - position;
          const buf = Buffer.alloc(len);
          readSync(fd, buf, 0, len, position);
          closeSync(fd);
          position = newSize;
          buf
            .toString('utf8')
            .split(/\r?\n/)
            .filter(Boolean)
            .forEach((line) => listeners.forEach((cb) => cb(line)));
        }
      } catch {
        // lecture transitoire ratée (rotation de fichier...), on ignore
      }
    });
  } catch (error) {
    throw new Error(`Impossible de surveiller le fichier de logs ${filePath}: ${(error as Error).message}`);
  }

  return {
    source: 'file',
    onLine: (cb) => {
      listeners.push(cb);
      pendingInitial.forEach((line) => cb(line));
      pendingInitial = [];
    },
    stop: () => watcher.close(),
  };
}

// --- Historique d'Ollama sans le bruit HTTP (18/12) ----------------------------------------------
//
// Ollama écrit une ligne [GIN] par requête reçue, et la WebUI l'interroge toutes les 2 s (/api/ps, /api/tags…) :
// mesuré le 18/12, 38 171 lignes HTTP sur 38 180 depuis le démarrage du conteneur. Les 1000 dernières lignes ne
// contenaient donc plus aucune ligne utile, et la page (HTTP masqué par défaut) paraissait vide. À l'ouverture, on
// remonte plus loin et on garde les dernières lignes utiles + quelques requêtes HTTP ; le direct, lui, envoie tout.
const HISTORY_SCAN_LINES = 200_000; // ~25 Mo de logs au plus, lus une fois à l'ouverture de la page
const HISTORY_HTTP_LINES = 200;      // requêtes HTTP gardées dans l'historique (le filtre HTTP reste utile)

const isOllamaHttpLine = (line: string) => line.startsWith('[GIN]');

async function startDockerSourceWithHistory(container: string, isNoise: (line: string) => boolean): Promise<LogEmitter> {
  // `until` / `since` sur le même instant : l'historique s'arrête là où le direct commence
  const now = new Date().toISOString();
  const { stdout, stderr } = await execFileAsync(
    'docker', ['logs', '--timestamps', '--tail', String(HISTORY_SCAN_LINES), '--until', now, container],
    { timeout: 30_000, maxBuffer: 256 * 1024 * 1024 },
  );
  // docker sépare la sortie standard et la sortie d'erreur du conteneur : on les remet dans l'ordre grâce à
  // l'horodatage (`--timestamps`, format RFC 3339 à la nanoseconde : l'ordre alphabétique est l'ordre du temps)
  const stamped = (stdout + '\n' + stderr).split(/\r?\n/).filter(Boolean).sort();
  const history = stamped.map((l) => l.slice(l.indexOf(' ') + 1));

  // en partant de la fin : les INITIAL_LINES dernières lignes utiles, les HISTORY_HTTP_LINES dernières requêtes
  const kept: string[] = [];
  let useful = 0;
  let noise = 0;
  for (let i = history.length - 1; i >= 0 && (useful < INITIAL_LINES || noise < HISTORY_HTTP_LINES); i--) {
    if (isNoise(history[i])) {
      if (noise++ < HISTORY_HTTP_LINES) kept.push(history[i]);
    } else if (useful++ < INITIAL_LINES) {
      kept.push(history[i]);
    }
  }
  kept.reverse();

  const live = startProcessSource('docker', 'docker', ['logs', '-f', '--since', now, container]);
  return {
    source: 'docker',
    onLine: (cb) => {
      kept.forEach((line) => cb(line)); // historique d'abord, puis le direct
      live.onLine(cb);
    },
    stop: live.stop,
  };
}

/**
 * Détecte automatiquement comment Ollama tourne (Docker, service systemd,
 * ou process natif écrivant dans un fichier) et retourne un flux de logs.
 */
export async function openOllamaLogStream(): Promise<LogEmitter> {
  const containerName = process.env.OLLAMA_DOCKER_CONTAINER || 'ollama';
  if (await dockerContainerRunning(containerName)) {
    return startDockerSourceWithHistory(containerName, isOllamaHttpLine);
  }

  if (await journalctlUnitExists('ollama')) {
    return startProcessSource('journalctl', 'journalctl', ['-u', 'ollama', '-f', '-n', String(INITIAL_LINES), '--no-pager']);
  }

  const filePath = process.env.OLLAMA_LOG_FILE || defaultLogFilePath();
  if (existsSync(filePath)) {
    return startFileTailSource(filePath);
  }

  throw new Error(
    `Impossible de trouver les logs d'Ollama (ni conteneur Docker "${containerName}", ni service systemd "ollama", ni fichier "${filePath}"). Définis la variable d'environnement OLLAMA_LOG_FILE si Ollama écrit ailleurs.`
  );
}

// --- Autres sources (partie 2 de l'étape 4bis, 18/12) --------------------------------------------

export interface LogSource {
  id: string            // 'ollama' | 'system' | 'provider-<id>'
  label: string
  kind: 'ollama' | 'system' | 'windows' | 'macos' | ProviderType  // format des lignes, pour les filtres de la page
}

/** Sources proposées par la page Logs : Ollama, le journal du système (Linux), chaque fournisseur ajouté qui a un conteneur */
export function listLogSources(): LogSource[] {
  const sources: LogSource[] = [{ id: 'ollama', label: 'Ollama', kind: 'ollama' }];
  if (platform() === 'linux') sources.push({ id: 'system', label: 'Système', kind: 'system' });
  if (platform() === 'win32') sources.push({ id: 'system', label: 'Système', kind: 'windows' });
  if (platform() === 'darwin') sources.push({ id: 'system', label: 'Système', kind: 'macos' });
  for (const p of getSettings().providers ?? []) {
    // sans conteneur connu (serveur distant…), pas de logs lisibles d'ici
    if (p.container) sources.push({ id: `provider-${p.id}`, label: p.name, kind: p.type });
  }
  return sources;
}

/**
 * Masque les secrets passés en argument à un serveur (llama-server écrit ses arguments dans ses logs, un par
 * ligne : « load:   --api-key » puis « load:   <clé> »). Même règle que l'onglet de configuration (maskArgs).
 */
function secretMasker(): (line: string) => string {
  let maskNext = false;
  return (line) => {
    if (maskNext) {
      maskNext = false;
      return line.replace(/\S+\s*$/, '••••');
    }
    const out = line
      .replace(/(--(?:api-key|hf-token)[ =])\S+/g, '$1••••')
      // toute variable *API_KEY= ou *_TOKEN= (LLAMA_ARG_API_KEY, STRATA_API_KEY, HF_TOKEN…), quel que soit le serveur
      .replace(/\b(\w*(?:API_KEY|_TOKEN|HF_TOKEN)=)\S+/g, '$1••••');
    if (/--(?:api-key|hf-token)\s*$/.test(out)) maskNext = true;
    return out;
  };
}

// journal du système : PRIORITY syslog (0 urgence … 7 debug) → niveau de la page
const PRIORITY_LEVEL = ['error', 'error', 'error', 'error', 'warn', 'info', 'info', 'debug'] as const;

function journalLine(raw: string): LogLine | null {
  let e: Record<string, unknown>;
  try { e = JSON.parse(raw); } catch { return raw; } // message de journalctl lui-même (droits…)
  // MESSAGE est un tableau d'octets quand il n'est pas du texte valide
  const msg = Array.isArray(e.MESSAGE) ? Buffer.from(e.MESSAGE as number[]).toString('utf8') : String(e.MESSAGE ?? '');
  const date = new Date(Number(e.__REALTIME_TIMESTAMP) / 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const when = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  const ident = String(e.SYSLOG_IDENTIFIER ?? e._COMM ?? '?') + (e._PID ? `[${e._PID}]` : '');
  return { line: `${when} ${ident}: ${msg}`, level: PRIORITY_LEVEL[Number(e.PRIORITY ?? 6)] ?? 'info' };
}

// Windows : l'Observateur d'événements, journaux « System » et « Application » (lisibles sans droits
// d'administrateur, contrairement à « Security »). Pas d'équivalent de `journalctl -f` : le script lit les 1000
// derniers événements, puis toutes les 2 s ceux dont le numéro (RecordId, propre à chaque journal) est plus grand
// que le dernier vu. Une ligne JSON par événement. Niveaux Windows : 1 critique, 2 erreur, 3 avertissement,
// 4 et 0 information, 5 détaillé. NON TESTÉ sous Windows : vérifié sous Linux le 18/12 dans pwsh (syntaxe, puis exécution avec un faux Get-WinEvent :
// tri, message manquant, suivi des nouveaux événements, accents).
const WINDOWS_EVENTS_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$logs = @('System', 'Application')
$seen = @{}
function Emit($e) {
  $m = $e.Message
  if (-not $m) { $m = "(événement $($e.Id) : message illisible)" }
  [pscustomobject]@{ t = $e.TimeCreated.ToString('yyyy-MM-dd HH:mm:ss'); log = $e.LogName; src = $e.ProviderName; lvl = [int]$e.Level; msg = $m.Trim() } | ConvertTo-Json -Compress
}
$all = @()
foreach ($l in $logs) {
  $ev = @(Get-WinEvent -LogName $l -MaxEvents ${INITIAL_LINES})
  $seen[$l] = if ($ev.Count) { $ev[0].RecordId } else { 0 }
  $all += $ev
}
$all | Sort-Object TimeCreated | Select-Object -Last ${INITIAL_LINES} | ForEach-Object { Emit $_ }
while ($true) {
  Start-Sleep -Seconds 2
  foreach ($l in $logs) {
    $new = @(Get-WinEvent -LogName $l -FilterXPath "*[System[EventRecordID>$($seen[$l])]]")
    if ($new.Count) {
      $seen[$l] = $new[0].RecordId
      $new | Sort-Object RecordId | ForEach-Object { Emit $_ }
    }
  }
}
`;

const WINDOWS_LEVEL: Record<number, 'error' | 'warn' | 'info' | 'debug'> = { 1: 'error', 2: 'error', 3: 'warn', 4: 'info', 0: 'info', 5: 'debug' };

function windowsEventLine(raw: string): LogLine | null {
  let e: { t?: string; log?: string; src?: string; lvl?: number; msg?: string };
  try { e = JSON.parse(raw); } catch { return raw; } // message de PowerShell lui-même
  return {
    line: `${e.t ?? '?'} ${e.src ?? '?'}: ${(e.msg ?? '').replace(/\r\n/g, '\n')}`, // messages sur plusieurs lignes
    level: WINDOWS_LEVEL[e.lvl ?? 4] ?? 'info',
    category: e.log === 'Application' ? 'application' : 'system',
  };
}

// macOS : journal unifié, commande `log`. `log stream` ne donne que le direct et `log show` que le passé : le direct
// est lancé d'abord et mis en attente, le temps de lire l'historique (5 dernières minutes — le journal de macOS est
// très bavard —, niveau par défaut : ni Info ni Debug), puis les deux sont raccordés sur l'horodatage (lignes du
// direct déjà présentes dans l'historique écartées). NON TESTÉ sur un Mac : vérifié sous Linux le 18/12 avec un faux
// programme `log` qui imite ses sorties JSON (`bin` sert à ce test).
const MACOS_LEVEL: Record<string, 'error' | 'warn' | 'info' | 'debug'> = { Fault: 'error', Error: 'error', Default: 'info', Info: 'info', Debug: 'debug' };

interface MacosEvent { timestamp?: string; messageType?: string; processImagePath?: string; processID?: number; eventMessage?: string }

function macosEventLine(e: MacosEvent): LogLine {
  const proc = (e.processImagePath ?? '').split('/').pop() || '?';
  return {
    // « 2026-12-18 15:43:41.123456+0100 » → à la seconde
    line: `${String(e.timestamp ?? '?').slice(0, 19)} ${proc}${e.processID ? `[${e.processID}]` : ''}: ${e.eventMessage}`,
    level: MACOS_LEVEL[e.messageType ?? ''] ?? 'info',
    category: proc === 'kernel' ? 'kernel' : 'services',
  };
}

/** Une ligne de `log` → événement, ou null (en-tête « Filtering the log data… », résumé de fin, ligne non JSON) */
function parseMacosEvent(raw: string): MacosEvent | null {
  try {
    const e = JSON.parse(raw);
    return e && typeof e.eventMessage === 'string' ? e : null;
  } catch {
    return null;
  }
}

export async function startMacosLogSource(bin = '/usr/bin/log'): Promise<LogEmitter> {
  const listeners: Array<(line: LogLine) => void> = [];
  let queue: LogLine[] | null = [];  // lignes prêtes avant que la page écoute
  const deliver = (l: LogLine) => (queue ? queue.push(l) : listeners.forEach((cb) => cb(l)));

  // 1. le direct d'abord, mis en attente (rien ne se perd pendant la lecture de l'historique)
  let waiting: MacosEvent[] | null = [];
  let lastHistory = '';
  const live = startProcessSource('oslog', bin, ['stream', '--style', 'ndjson', '--level', 'default'], (raw) => {
    const e = parseMacosEvent(raw);
    if (e) {
      if (waiting) waiting.push(e);
      else deliver(macosEventLine(e));
    }
    return null; // tout passe par deliver()
  });
  live.onLine(deliver); // seulement les erreurs de lancement (`log` introuvable) : les autres lignes renvoient null

  // 2. l'historique (horodatages du même format, même fuseau : l'ordre alphabétique est celui du temps)
  try {
    const { stdout } = await execFileAsync(bin, ['show', '--style', 'ndjson', '--last', '5m'], { timeout: 60_000, maxBuffer: 256 * 1024 * 1024 });
    const history = stdout.split(/\r?\n/).map(parseMacosEvent).filter((e): e is MacosEvent => e != null).slice(-INITIAL_LINES);
    history.forEach((e) => deliver(macosEventLine(e)));
    lastHistory = history.at(-1)?.timestamp ?? '';
  } catch {
    // historique illisible : le direct seul
  }

  // 3. raccord : ce que le direct a reçu entre-temps, sans ce qui était déjà dans l'historique
  for (const e of waiting) if ((e.timestamp ?? '') > lastHistory) deliver(macosEventLine(e));
  waiting = null;

  return {
    source: 'oslog',
    onLine: (cb) => {
      listeners.push(cb);
      queue?.forEach((l) => cb(l));
      queue = null;
    },
    stop: live.stop,
  };
}

/** Flux de logs d'une source de listLogSources() ; erreur si la source est inconnue ou illisible */
export async function openLogStream(sourceId: string): Promise<LogEmitter> {
  if (sourceId === 'ollama') return openOllamaLogStream();

  if (sourceId === 'system') {
    if (platform() === 'win32') {
      return startProcessSource('eventlog', 'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WINDOWS_EVENTS_SCRIPT], windowsEventLine);
    }
    if (platform() === 'darwin') return startMacosLogSource();
    if (platform() !== 'linux') throw new Error('Journal du système disponible sous Linux, Windows et macOS seulement');
    return startProcessSource('journalctl', 'journalctl', ['-f', '-n', String(INITIAL_LINES), '-o', 'json', '--no-pager'], journalLine);
  }

  const provider = sourceId.startsWith('provider-') ? getProvider(sourceId.slice('provider-'.length)) : undefined;
  if (!provider) throw new Error(`Source de logs inconnue : ${sourceId}`);
  if (!provider.container) throw new Error(`« ${provider.name} » n'a pas de conteneur Docker renseigné (Paramétrage → Général)`);
  // nom de conteneur validé à l'enregistrement (^[\w.-]{1,64}$), passé en argument (pas de shell)
  if (!(await dockerContainerRunning(provider.container))) {
    throw new Error(`Le conteneur « ${provider.container} » de ${provider.name} ne tourne pas`);
  }
  return startProcessSource('docker', 'docker', ['logs', '-f', '--tail', String(INITIAL_LINES), provider.container], secretMasker());
}
