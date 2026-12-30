import { execFile } from 'node:child_process';
import { request } from 'node:http';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { isBenchmarkRunning } from './benchmark.service';
import { freeProvidersGpu } from './chatProviders.service';
import { readGgufInfo } from './gguf.service';
import { readPreset, updatePreset } from './llamacppPresets.service';
import { getLoadedModels, unloadModel } from './ollama.service';
import { MARGIN_MIB, tunePreset, type Measure, type Trial, type TrialResult, type TuningResult } from './presetTuning';
import { recordTuning } from './presetTuningRecords.service';
import { authHeaders, readContainer, type ContainerInfo } from './providers.service';
import { getSettings, type ProviderSetting } from './settings.service';

const execFileAsync = promisify(execFile);

// --- Réglage automatique d'un preset MoE (n-cpu-moe et ubatch-size), 29/12 ------------------------------------
//
// Ce fichier fait les essais ; le choix des essais et du meilleur est dans presetTuning.ts (sans effet de bord, testé).
//
// Chaque essai tourne dans un conteneur TEMPORAIRE : même image, même commande et mêmes volumes que le vrai
// llama-server, mais avec un models.ini réduit au preset essayé. Le preset est donc lu exactement comme en usage
// réel, et le vrai models.ini n'est touché qu'au moment d'« Appliquer ».
// Le vrai conteneur n'est pas arrêté, seulement vidé de son modèle (le routeur seul n'occupe pas la carte
// graphique) : si la WebUI s'arrête en plein réglage, il reste utilisable. Benchmark et chat sont refusés pendant
// ce temps (tuningInProgress), un autre modèle fausserait les mesures.

const TEMP_CONTAINER = 'beaverlab-reglage';
const SAMPLE_TOKENS = 8000; // prompt d'un essai : plusieurs ubatch (4096 au plus) ; le contexte plein est vérifié à la fin
const GEN_TOKENS = 200;
const FILL = 0.9; // part du contexte remplie à la vérification finale

export type TuningEvent =
  | { event: 'start', preset: string, layers: number, context: number, current: Trial, marginMib: number }
  | { event: 'trial_start', cpuMoe: number, ubatch: number, full: boolean } // full : vérification, contexte plein
  | ({ event: 'trial' } & TrialResult)
  | { event: 'done', best: TrialResult | null, keepCurrent: boolean }
  | { event: 'error', message: string };

let running: { provider: string, preset: string } | null = null;
export const tuningInProgress = () => running;

/** À appeler avant d'utiliser la carte graphique (benchmark, chat, redémarrage) */
export function refuseDuringTuning(): void {
  if (running) throw createError({ statusCode: 409, statusMessage: `Réglage automatique de ${running.preset} en cours : attendre sa fin ou l'arrêter` });
}

const removeTemp = () => execFileAsync('docker', ['rm', '-f', TEMP_CONTAINER], { timeout: 60000 }).then(() => undefined, () => undefined);
// conteneur resté d'un réglage coupé par l'arrêt du serveur : il occuperait la carte graphique pour rien
void removeTemp();

const lastResults = new Map<string, TuningResult>(); // « fournisseur\tpreset » : seul un couple essayé peut être appliqué
const resultKey = (provider: ProviderSetting, preset: string) => `${provider.id}\t${preset}`;

const fail = (statusCode: number, statusMessage: string) => createError({ statusCode, statusMessage });

async function freeVramMib(): Promise<number> {
  const { stdout } = await execFileAsync('nvidia-smi', ['--query-gpu=memory.free', '--format=csv,noheader,nounits'], { timeout: 5000 });
  return Math.min(...stdout.trim().split('\n').map(Number)); // plusieurs cartes : la plus serrée
}

// node:http et pas fetch : la lecture d'un long prompt dure plusieurs minutes sans rien renvoyer, et fetch coupe
// une réponse dont les en-têtes tardent plus de 5 minutes
function post(url: string, body: unknown, headers: Record<string, string>, signal: AbortSignal): Promise<any> {
  return new Promise((resolve, reject) => {
    const req = request(url, { method: 'POST', signal, headers: { 'Content-Type': 'application/json', ...headers } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { text += chunk; });
      res.on('error', reject);
      res.on('end', () => {
        let json: any = null;
        try { json = JSON.parse(text); } catch { /* réponse coupée ou en texte */ }
        if (res.statusCode === 200 && json) resolve(json);
        else reject(new Error(json?.error?.message ?? `HTTP ${res.statusCode}`));
      });
    });
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
}

// Texte de remplissage, différent d'un paragraphe à l'autre
function filler(chars: number): string {
  let text = '';
  for (let i = 1; text.length < chars; i++) {
    text += `Paragraphe ${i}. Le service numéro ${i * 7} reçoit les commandes du dépôt ${i * 13}, vérifie leur contenu, `
      + `puis enregistre ${i * 3} lignes dans la base de données avant de prévenir l'équipe chargée de la livraison.\n`;
  }
  return text.slice(0, chars);
}

/** Pourquoi le modèle n'a pas tourné : dernière ligne d'erreur utile des journaux du conteneur temporaire */
async function failureReason(fallback: string): Promise<string> {
  try {
    const { stdout, stderr } = await execFileAsync('docker', ['logs', '--tail', '200', TEMP_CONTAINER], { timeout: 5000, maxBuffer: 8 * 1024 * 1024 });
    const lines = (stdout + stderr).split('\n');
    if (lines.some((l) => /out of memory|failed to allocate|unable to allocate/i.test(l))) return 'mémoire de la carte graphique insuffisante';
    // le routeur perd le contact avec le moteur : celui-ci s'est arrêté net pendant la requête, sans dire pourquoi
    if (lines.some((l) => /failed to read connection/i.test(l))) return 'le moteur a planté pendant la requête (souvent la mémoire de la carte graphique)';
    const line = lines.filter((l) => /\berror\b|failed/i.test(l)).pop();
    return (line ?? fallback).trim().slice(0, 200);
  } catch {
    return fallback;
  }
}

interface Session {
  provider: ProviderSetting
  image: string
  command: string[]
  mounts: ContainerInfo['mounts']
  presetsTarget: string // chemin de models.ini dans le conteneur
  iniFile: string // models.ini réduit, sur l'hôte
  preset: string
  common: Record<string, string>
  own: Record<string, string>
  context: number
  charsPerToken: number | null // mesuré au premier essai
  idleFreeMib: number | null // VRAM libre sans modèle chargé, au départ
  signal: AbortSignal
}

const iniText = (s: Session, values: Record<string, string>) => {
  const block = (o: Record<string, string>) => Object.entries(o).map(([k, v]) => `${k} = ${v}`).join('\n');
  return `[*]\n${block(s.common)}\n\n[${s.preset}]\n${block(values)}\n`;
};

const settingsOf = (t: Trial) => ({
  'n-cpu-moe': String(t.cpuMoe),
  'ubatch-size': String(t.ubatch),
  'batch-size': String(Math.max(2048, t.ubatch)), // llama-server ramène ubatch à batch s'il le dépasse (défaut 2048)
  parallel: '1', // sinon le bloc de lecture est partagé entre plusieurs requêtes et prend plus de VRAM
});

/** Démarre le routeur temporaire (sans charger le modèle) et renvoie son adresse. Un échec ICI n'est pas un manque
 *  de VRAM : il arrête tout le réglage. */
async function startTemp(s: Session, trial: Trial): Promise<string> {
  await removeTemp();
  await writeFile(s.iniFile, iniText(s, { ...s.own, ...settingsOf(trial) }), 'utf-8');
  const i = s.command.indexOf('--port');
  const port = i >= 0 ? s.command[i + 1]! : '8080';
  const volumes = s.mounts.flatMap((m) => ['-v', `${m.destination === s.presetsTarget ? s.iniFile : m.source}:${m.destination}:ro`]);
  try {
    await execFileAsync('docker', ['run', '-d', '--name', TEMP_CONTAINER, '--gpus', 'all', '-p', `127.0.0.1::${port}`, ...volumes, s.image, ...s.command], { timeout: 60000 });
  } catch (e: any) {
    // jamais e.message : il contient la commande entière, donc la clé API si elle est en argument
    throw new Error(`conteneur temporaire non démarré : ${String(e?.stderr ?? '').trim().split('\n').pop()?.slice(0, 200) || 'erreur de docker run'}`);
  }
  const { stdout } = await execFileAsync('docker', ['port', TEMP_CONTAINER, `${port}/tcp`], { timeout: 5000 });
  const origin = `http://${stdout.trim().split('\n')[0]}`;
  for (let n = 0; n < 60; n++) {
    s.signal.throwIfAborted();
    const ready = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);
    if (ready) return origin;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`le llama-server temporaire ne répond pas : ${await failureReason('aucune erreur dans ses journaux')}`);
}

// Un programme ouvert ou fermé en cours de route change la VRAM disponible : les essais ne se comparent plus (vu le
// 29/12 : 536 Mio pris par un jeu en streaming au 3e essai, et un mauvais réglage proposé). Vérifié sans modèle chargé,
// avant et après chaque essai ; quelques secondes d'attente, car la VRAM d'un moteur arrêté n'est pas rendue aussitôt.
const IDLE_TOLERANCE_MIB = 150;
async function checkIdleVram(s: Session): Promise<void> {
  let free = await freeVramMib();
  s.idleFreeMib ??= free;
  for (let n = 0; n < 8 && Math.abs(free - s.idleFreeMib) > IDLE_TOLERANCE_MIB; n++) {
    s.signal.throwIfAborted();
    await new Promise((r) => setTimeout(r, 1000));
    free = await freeVramMib();
  }
  const change = s.idleFreeMib - free;
  if (Math.abs(change) <= IDLE_TOLERANCE_MIB) return;
  const apps = await execFileAsync('nvidia-smi', ['--query-compute-apps=process_name', '--format=csv,noheader'], { timeout: 5000 })
    .then(({ stdout }) => [...new Set(stdout.trim().split('\n').filter(Boolean).map((name) => name.split('/').pop()))].join(', '), () => '');
  throw new Error(change > 0
    ? `Un autre programme a pris ${change} Mio sur la carte graphique pendant le réglage${apps ? ` (${apps})` : ''} : les essais ne sont plus comparables. Le fermer, puis relancer.`
    : `Un autre programme a libéré ${-change} Mio sur la carte graphique pendant le réglage : les essais ne sont plus comparables. Relancer.`);
}

/** Un essai réel : chargement, puis lecture d'un long prompt et génération. */
async function measure(s: Session, trial: Trial, full: boolean): Promise<Measure> {
  const origin = await startTemp(s, trial);
  await checkIdleVram(s); // le routeur vide n'occupe pas la carte
  let freeMib = Infinity;
  let polling = true;
  const poll = (async () => {
    while (polling) {
      freeMib = Math.min(freeMib, await freeVramMib().catch(() => Infinity));
      await new Promise((r) => setTimeout(r, 1000));
    }
  })();
  const chat = (content: string, tokens: number) => post(`${origin}/v1/chat/completions`, {
    model: s.preset, messages: [{ role: 'user', content }], max_tokens: tokens, temperature: 0,
    cache_prompt: false, ignore_eos: true, // toujours le même nombre de tokens, même si le modèle voudrait s'arrêter
  }, authHeaders(s.provider.api_key), s.signal);
  try {
    // échauffement : charge le modèle, et mesure une fois combien de caractères font un token pour lui
    const warmup = filler(1500);
    const first = await chat(warmup, 8);
    if (!s.charsPerToken && first.timings?.prompt_n > 0) s.charsPerToken = warmup.length / first.timings.prompt_n;
    const room = Math.floor(s.context * FILL) - GEN_TOKENS;
    const tokens = Math.max(100, full ? room : Math.min(SAMPLE_TOKENS, room));
    const { timings } = await chat(filler(Math.floor(tokens * (s.charsPerToken ?? 2.5))), Math.min(GEN_TOKENS, Math.floor(s.context / 8)));
    if (!timings) throw new Error('réponse sans mesures (timings)');
    return { ok: true, gen: timings.predicted_per_second, read: timings.prompt_per_second, freeMib: Number.isFinite(freeMib) ? freeMib : undefined };
  } catch (e) {
    s.signal.throwIfAborted(); // « Arrêter » n'est pas un essai raté
    return { ok: false, error: await failureReason(e instanceof Error ? e.message : String(e)) };
  } finally {
    polling = false;
    await poll;
  }
}

/** Fichier du modèle sur l'hôte, d'après les volumes du conteneur */
function hostPath(info: ContainerInfo, path: string): string | null {
  const mount = info.mounts.find((m) => path.startsWith(`${m.destination.replace(/\/$/, '')}/`));
  return mount ? join(mount.source, path.slice(mount.destination.replace(/\/$/, '').length)) : null;
}

/** Vérifie tout ce qui peut l'être avant d'ouvrir le flux, puis renvoie la fonction qui lance les essais. */
export async function prepareTuning(provider: ProviderSetting, preset: string, signal: AbortSignal): Promise<(emit: (e: TuningEvent) => void) => Promise<void>> {
  refuseDuringTuning();
  running = { provider: provider.id, preset }; // réservé tout de suite : deux clics ne lancent pas deux réglages
  try {
    if (await isBenchmarkRunning()) throw fail(409, 'Un benchmark est en cours : le réglage automatique fausserait ses mesures');
    const info = provider.container ? await readContainer(provider.container) : null;
    if (!info) throw fail(409, 'Conteneur du fournisseur introuvable');
    const found = await readPreset(info, preset);
    if (!found) throw fail(404, `Preset inconnu : ${preset}`);
    const values = { ...found.common, ...found.own };
    const file = values.model ? hostPath(info, values.model) : null;
    const gguf = file ? await readGgufInfo(file).catch(() => null) : null;
    if (!gguf?.block_count) throw fail(409, 'Fichier du modèle illisible : nombre de couches inconnu');
    if (!gguf.expert_count) throw fail(400, 'Réglage automatique réservé aux modèles MoE (avec experts)');
    await freeVramMib().catch(() => { throw fail(409, 'nvidia-smi introuvable : la mémoire de la carte graphique ne peut pas être mesurée'); });

    // image et commande EXACTES du conteneur (readContainer masque les secrets de la commande)
    const { stdout } = await execFileAsync('docker', ['inspect', '-f', '{{.Image}}\n{{json .Config.Cmd}}', provider.container!], { timeout: 5000 });
    const [image, cmd] = stdout.trim().split('\n');
    const command: string[] = JSON.parse(cmd!) ?? [];
    const layers = gguf.block_count;
    const context = Number(values['ctx-size']) || gguf.context_length || 4096;
    const current: Trial = {
      cpuMoe: Math.min(layers, Number(values['n-cpu-moe'] ?? 0)),
      ubatch: Number(values['ubatch-size']) || 512,
    };
    const session: Session = {
      provider, image: image!, command, mounts: info.mounts, presetsTarget: command[command.indexOf('--models-preset') + 1]!,
      iniFile: `${found.where.file}.reglage`, preset, common: found.common, own: found.own, context, charsPerToken: null, idleFreeMib: null, signal,
    };

    return async (emit) => {
      try {
        emit({ event: 'start', preset, layers, context, current, marginMib: MARGIN_MIB });
        for (const m of await getLoadedModels().catch(() => [])) await unloadModel(m.name);
        await freeProvidersGpu(getSettings().providers ?? [], () => undefined);
        await new Promise((r) => setTimeout(r, 3000)); // la VRAM est rendue un peu après la réponse
        const run = (full: boolean) => async (trial: Trial) => {
          signal.throwIfAborted();
          emit({ event: 'trial_start', ...trial, full });
          const result = await measure(session, trial, full);
          await removeTemp();
          await checkIdleVram(session);
          return result;
        };
        const result = await tunePreset({
          layers, context, current,
          onTrial: (t) => emit({ event: 'trial', ...t }),
          // contexte court : les essais l'ont déjà rempli
          verify: context * FILL - GEN_TOKENS > SAMPLE_TOKENS ? run(true) : undefined,
        }, run(false));
        // sans « parallel = 1 », les réglages actuels ne sont pas vraiment ceux qui ont été mesurés
        if (values.parallel !== '1') result.keepCurrent = false;
        lastResults.set(resultKey(provider, preset), result);
        // rien à appliquer : les réglages actuels viennent d'être confirmés
        if (result.keepCurrent) recordTuning(provider.id, preset, values, result.trials[0]!);
        emit({ event: 'done', best: result.best, keepCurrent: result.keepCurrent });
      } catch (e) {
        if (!signal.aborted) emit({ event: 'error', message: e instanceof Error ? e.message : String(e) });
      } finally {
        await removeTemp();
        await rm(session.iniFile, { force: true }).catch(() => undefined);
        running = null;
      }
    };
  } catch (e) {
    running = null;
    throw e;
  }
}

/** Écrit dans models.ini un couple mesuré par le dernier réglage de ce preset, avec ses mesures en commentaire. */
export async function applyTuning(provider: ProviderSetting, preset: string, trial: Trial): Promise<void> {
  const t = lastResults.get(resultKey(provider, preset))?.trials.find((x) => x.ok && x.cpuMoe === trial.cpuMoe && x.ubatch === trial.ubatch);
  if (!t) throw fail(409, 'Ce réglage n\'a pas été essayé (ou la WebUI a redémarré depuis) : relancer le réglage automatique');
  const info = provider.container ? await readContainer(provider.container) : null;
  if (!info) throw fail(409, 'Conteneur du fournisseur introuvable');
  const n = (v: number | undefined) => (v ?? 0).toFixed(1).replace('.', ',');
  const date = new Date().toLocaleDateString('fr-FR');
  await updatePreset(provider, info, preset, settingsOf(t), {
    'n-cpu-moe': `réglage automatique du ${date} : ${n(t.gen)} tok/s, ${t.freeMib ?? '?'} Mio de VRAM libres`,
    'ubatch-size': `réglage automatique du ${date} : lecture du prompt ${n(t.read)} tok/s`,
  });
  const written = await readPreset(info, preset);
  if (written) recordTuning(provider.id, preset, { ...written.common, ...written.own }, t);
}
