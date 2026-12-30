import { randomInt, randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { blind, duelPath, exclusive, readDuels, writeDuel } from './arena.service';
import { isBenchmarkRunning } from './benchmark.service';
import { validateChatOptions, type ChatRequest } from './chat.service';
import { openChat } from './chatEngine.service';
import { getModelsList } from './ollama.service';
import { refuseDuringTuning } from './presetTuning.service';
import { providerModelList } from './providerModels.service';
import { getProvider, getSettings } from './settings.service';
import { pickModels, type Duel, type DuelSide } from '#shared/arena';

// --- Arena : duel sur une question de l'utilisateur ----------------------------------------------------------------
// Les deux modèles du fournisseur global répondent L'UN APRÈS L'AUTRE (la carte graphique n'en tient pas deux). La
// génération vit ici, pas dans la requête du navigateur : changer de page ne l'arrête pas, la page relit son état.
// Ni les noms ni la vitesse ne partent vers la page avant le vote ; l'ordre de passage et le côté sont tirés au sort
// séparément.

const MAX_QUESTION = 20_000; // caractères
// mêmes réglages pour les deux ; le reste (température…) est celui de chaque modèle. Contexte d'un preset : le sien
const OPTIONS = { num_ctx: 8192, num_predict: 6144 };

interface ArenaModel {
  name: string // nom au comparatif
  label: string // nom pour le moteur
  ollama_model: string | null
  capabilities: string[]
}

const fail = (statusCode: number, statusMessage: string): never => {
  throw createError({ statusCode, statusMessage });
};

function globalProvider() {
  const id = getSettings().global_provider;
  return id ? getProvider(id) : undefined;
}

/** Modèles proposés : ceux du fournisseur global qui génèrent du texte, comme dans le chat. */
export async function arenaModels(): Promise<{ provider: string, models: ArenaModel[] }> {
  const provider = globalProvider();
  const models = provider
    ? (await providerModelList(provider)).map((m) => ({ name: m.name, label: m.preset, ollama_model: m.ollama_model, capabilities: m.capabilities }))
    : (await getModelsList() as Array<{ name: string, capabilities?: string[] }>).map((m) => ({ name: m.name, label: m.name, ollama_model: null, capabilities: m.capabilities ?? [] }));
  return { provider: provider?.name ?? 'Ollama', models: models.filter((m) => m.capabilities.includes('completion')) };
}

let job: { question: string, step: number, controller: AbortController } | null = null;
let lastError: string | null = null; // échec de la dernière génération, jusqu'à la suivante

/** À appeler avant de lancer un benchmark : les deux se partageraient la carte graphique. */
export function refuseDuringArena(): void {
  if (job) fail(409, 'L\'Arena fait répondre deux modèles : attendre la fin du duel ou l\'arrêter');
}

const pendingQuestion = async () => (await readDuels()).find((d) => !d.vote && d.source === 'question') ?? null;

export async function questionState() {
  const running = job && { question: job.question, step: job.step };
  const pending = running ? null : await pendingQuestion();
  return { running, error: lastError, duel: pending && blind(pending) };
}

async function answer(model: ArenaModel, question: string, think: boolean, seed: number, signal: AbortSignal): Promise<DuelSide> {
  const provider = globalProvider();
  const req: ChatRequest = {
    model: model.label, provider: provider?.id ?? 'ollama', messages: [{ role: 'user', content: question }], system: '',
    options: validateChatOptions({ ...OPTIONS, seed }),
    think: model.capabilities.includes('thinking') ? think : null, continue: false,
  };
  const { body } = await openChat(req, signal);
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let [buffer, response, thinking] = ['', '', ''];
  let last: Record<string, any> | null = null;
  const read = (line: string) => {
    if (!line.trim()) return;
    const chunk = JSON.parse(line);
    if (chunk.error) throw new Error(chunk.error);
    response += chunk.message?.content ?? '';
    thinking += chunk.message?.thinking ?? '';
    if (chunk.done) last = chunk;
  };
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    lines.forEach(read);
  }
  read(buffer);
  const end = last as Record<string, any> | null;
  const cut = end?.done_reason === 'length';
  if (!response.trim()) throw new Error(cut ? 'aucune réponse avant la limite de tokens (réflexion trop longue)' : 'réponse vide');
  const seconds = (ns: unknown) => (typeof ns === 'number' ? ns / 1e9 : 0);
  const [tokens, generation] = [end?.eval_count ?? 0, seconds(end?.eval_duration)];
  return {
    model: model.name, provider: provider ? (provider.type === 'llamacpp' ? 'llama.cpp' : provider.name) : 'Ollama', ollama_model: model.ollama_model,
    response, judge_score: null, tokens,
    tokens_per_sec: generation ? Math.round((tokens / generation) * 10) / 10 : 0,
    elapsed_sec: Math.round((seconds(end?.total_duration) - seconds(end?.load_duration)) * 10) / 10,
    ...(thinking ? { thinking } : {}), ...(cut ? { cut } : {}),
  };
}

async function generate(current: NonNullable<typeof job>, models: ArenaModel[], think: boolean): Promise<void> {
  const seed = randomInt(2 ** 31 - 1);
  const order = randomInt(2) ? models : [...models].reverse();
  const sides: DuelSide[] = [];
  for (const [i, model] of order.entries()) {
    current.step = i + 1;
    try {
      sides.push(await answer(model, current.question, think, seed, current.controller.signal));
    } catch (error: any) {
      throw new Error(`${model.label} : ${error?.statusMessage ?? error?.message ?? 'échec de la génération'}`);
    }
  }
  const [a, b] = randomInt(2) ? sides : [...sides].reverse();
  const id = randomUUID();
  const title = current.question.replace(/\s+/g, ' ').trim();
  const duel: Duel = {
    id, source: 'question', key: id, test: { id: 'question', label: title.length > 80 ? `${title.slice(0, 79)}…` : title, category: 'question' },
    question: current.question, a: a!, b: b!, created_at: new Date().toISOString(), vote: null, voted_at: null,
  };
  await exclusive(async () => {
    if (!current.controller.signal.aborted) await writeDuel(duel);
  });
}

/** Lance un duel ; la réponse part tout de suite, la page suit questionState(). models : noms, ou null = au hasard. */
export const askDuel = (body: any) => exclusive(async () => {
  const question = typeof body?.question === 'string' ? body.question.trim() : '';
  if (!question) fail(400, 'Question vide');
  if (question.length > MAX_QUESTION) fail(400, `Question trop longue (${MAX_QUESTION.toLocaleString('fr-FR')} caractères au plus)`);
  const chosen = Array.isArray(body.models) && body.models.length === 2 ? body.models : [null, null];
  if (chosen[0] && chosen[0] === chosen[1]) fail(400, 'Choisis deux modèles différents');
  if (job) fail(409, 'Un duel est déjà en cours');
  if (await pendingQuestion()) fail(409, 'Un duel attend ton vote');
  // service en ligne : rien sur la carte graphique
  if (!globalProvider()?.cloud) {
    refuseDuringTuning();
    if (await isBenchmarkRunning()) fail(409, 'Un benchmark est en cours : le duel fausserait ses mesures, attendre sa fin');
  }

  const { provider, models } = await arenaModels().catch(() => fail(502, 'Liste des modèles illisible : le fournisseur ne répond pas'));
  const missing = chosen.find((name: unknown) => name && !models.some((m) => m.name === name));
  if (missing) fail(400, 'Modèle absent de la liste : recharge la page');
  const picked = pickModels(chosen as [string | null, string | null], models, (await readDuels()).filter((d) => d.vote));
  if (!picked) fail(400, `Il faut au moins deux modèles différents dans ${provider}`);

  const current = { question, step: 1, controller: new AbortController() };
  job = current;
  lastError = null;
  generate(current, picked!, body.think === true).catch((error) => {
    if (!current.controller.signal.aborted) lastError = error.message;
  }).finally(() => {
    if (job === current) job = null;
  });
});

/** Arrête la génération en cours, ou abandonne le duel qui attend un vote. */
export async function dropQuestion(): Promise<void> {
  lastError = null;
  job?.controller.abort();
  job = null;
  // même après un arrêt : le duel était peut-être en train de s'enregistrer
  await exclusive(async () => {
    const pending = await pendingQuestion();
    if (pending) await rm(duelPath(pending.id), { force: true });
  });
}
